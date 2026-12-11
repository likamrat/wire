// The WIRE plugin's closing-summary hook where PowerShell isn't the shell (macOS, Linux): before task_complete in a turn WIRE didn't
// answer and that changed no files, the summary keeps only the reply's own finding (preToolUse, modifiedArgs). A sentence that points
// back at the reply ("I explained it above"), narrates the work, or says something the reply never said is dropped; with nothing left,
// the reply's first sentences stand in. WIRE's answers are checked by the WIRE extension (wire-completion.mjs). Same rules as
// closing-summary.ps1, from routes.json.
import { closeSync, existsSync, openSync, readFileSync, readSync, statSync } from "node:fs";
import os from "node:os";
import { fileURLToPath } from "node:url";
import path from "node:path";

const { notTyped, unposted, pointer, process: work } = JSON.parse(readFileSync(new URL("./routes.json", import.meta.url), "utf8"));
const CHANGES = /^(edit|create|write|apply_patch|str_replace\w*|powershell|bash|shell|write_\w+)$/;
const POINTER = new RegExp(pointer, "i"), PROCESS = new RegExp(work, "i"), NOT_TYPED = new RegExp(notTyped);
const WORD = /[\p{L}\p{N}][\p{L}\p{N}+#.'’-]*[\p{L}\p{N}]|[\p{L}\p{N}]/gu;
const COMMON = new Set("the and for with that this from you your are was were its into can not but has have will then than when which what also one any all each only more most other there their they them how use using just about".split(" "));
const words = text => (String(text).toLowerCase().match(WORD) ?? []).filter(word => word.length >= 3 && !COMMON.has(word));
const sentences = text => String(text).split(/(?<=[.!?])\s+/).map(item => item.trim()).filter(Boolean);
const TAIL = 4 * 1024 * 1024;

// The current turn's events, newest first, back to the question the user typed.
export function turnOf(lines) {
    let replies = [], wire = false, changed = false;
    for (let i = lines.length - 1; i >= 0; i--) {
        let event;
        try { event = JSON.parse(lines[i]); } catch { continue; }
        const data = event?.data ?? {}, main = !event?.agentId;
        if (event?.type === "user.message" && main) {
            const content = String(data.content ?? "").trim();
            if (content && !data.isAutopilotContinuation && content !== unposted && !NOT_TYPED.test(content)) break;
        } else if (event?.type === "assistant.message") {
            if (String(data.content ?? "").trim()) replies.unshift(String(data.content));
        } else if (event?.type === "tool.execution_start") {
            const name = String(data.toolName ?? "");
            if (/^wire_/.test(name)) wire = true;
            if (main && CHANGES.test(name)) changed = true;
        }
    }
    return { reply: replies.join("\n\n"), wire, changed };
}

// The reply's finding: its first sentence with a share ("65% (13 of 20)"), else its first lines of prose (not a heading, table,
// quote or code), one sentence, or two when the first is short.
export function findingOf(reply) {
    const prose = String(reply).replace(/```[\s\S]*?(```|$)/g, "\n").split("\n").map(line => line.trim().replace(/^([-*]|\d+\.)\s+/, "").replace(/\*\*/g, ""))
        .filter(line => line && !/^(#|\||>)/.test(line));
    const figure = prose.flatMap(sentences).find(sentence => /\d+(\.\d+)?% \(/.test(sentence));
    if (figure) return figure;
    const first = sentences(prose[0] ?? "");
    return (first[0]?.length < 80 && first[1] ? first.slice(0, 2) : first.slice(0, 1)).join(" ").replace(/[:;,]$/, ".");
}

// The summary's sentences that state the reply's own finding: never a pointer, never the agent's own work, never a word the reply didn't use.
export function closingSummary(summary, reply) {
    const known = new Set(words(reply));
    const all = sentences(summary);
    const kept = all.filter(sentence => {
        if (POINTER.test(sentence) || PROCESS.test(sentence)) return false;
        const said = words(sentence);
        return said.length > 0 && said.filter(word => known.has(word)).length / said.length >= 0.8;
    });
    if (kept.length === all.length) return null;
    return kept.length ? kept.join(" ") : findingOf(reply) || null;
}

function tail(file) {
    const size = statSync(file).size, start = Math.max(0, size - TAIL), buffer = Buffer.alloc(size - start), fd = openSync(file, "r");
    try { readSync(fd, buffer, 0, buffer.length, start); } finally { closeSync(fd); }
    const lines = buffer.toString("utf8").split("\n");
    return start ? lines.slice(1) : lines;
}

export function transcriptOf(input, env = process.env) {
    if (typeof input?.transcriptPath === "string") return input.transcriptPath;
    const id = String(input?.sessionId ?? "").replace(/[^A-Za-z0-9-]/g, "");
    return id ? path.join(env.COPILOT_HOME || path.join(os.homedir(), ".copilot"), "session-state", id, "events.jsonl") : "";
}

export function summaryDecision(input, env = process.env) {
    if (input?.toolName !== "task_complete" || input?.agentId || typeof input?.toolArgs?.summary !== "string") return {};
    const file = transcriptOf(input, env);
    if (!file || !existsSync(file)) return {};
    const { reply, wire, changed } = turnOf(tail(file));
    if (wire || changed || !reply.trim()) return {};
    const summary = closingSummary(input.toolArgs.summary, reply);
    return summary ? { modifiedArgs: { ...input.toolArgs, summary } } : {};
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    let raw = "";
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", chunk => { raw += chunk; });
    process.stdin.on("end", () => {
        let output = {};
        try { output = summaryDecision(JSON.parse(raw || "{}")); } catch {}
        process.stdout.write(JSON.stringify(output));
    });
}
