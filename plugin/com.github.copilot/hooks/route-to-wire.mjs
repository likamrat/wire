// The WIRE plugin's prompt hook where PowerShell isn't the shell (macOS, Linux): a chat's first question, typed by the user, that
// WIRE answers gets a short routing note added to the model's copy of it (userPromptTransformed); the prompt the user sees is
// unchanged and any other question passes through untouched. Never a sub-agent's prompt, another session's or a system message, or a
// later question in the chat. Same rules as route-to-wire.ps1, from routes.json.
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import { fileURLToPath } from "node:url";
import path from "node:path";

const { routes, notTyped, appended } = JSON.parse(readFileSync(new URL("./routes.json", import.meta.url), "utf8"));

// Whether this prompt is one the user typed: not a sub-agent's, and not another session's, a forwarded or a system message.
export const typedByUser = input => !input?.agentId && !input?.agentType
    && !new RegExp(notTyped).test(`${input?.prompt ?? ""}\n${input?.transformedPrompt ?? ""}`);

export function routedPrompt(input) {
    // Only the user's words: what the app appends after them (a system notification) never decides a route.
    const prompt = typeof input?.prompt === "string" ? input.prompt.replace(new RegExp(appended), "") : "";
    const content = typeof input?.transformedPrompt === "string" ? input.transformedPrompt : "";
    if (!typedByUser(input)) return {};
    const route = routes.find(item => new RegExp(item.pattern, "i").test(prompt) && !(item.unless && new RegExp(item.unless, "i").test(prompt)));
    return route && content ? { modifiedTransformedPrompt: `${content}\n\n${route.note}` } : {};
}

// A chat's first typed question only: each chat leaves a small marker, and markers older than a week are cleared.
function firstInChat(input) {
    const id = String(input?.sessionId ?? "").replace(/[^A-Za-z0-9-]/g, "");
    if (!id) return true;
    const marks = path.join(process.env.COPILOT_PLUGIN_DATA || os.tmpdir(), "wire-prompt-hook"), mark = path.join(marks, id);
    const first = !existsSync(mark);
    mkdirSync(marks, { recursive: true });
    writeFileSync(mark, "");
    for (const name of readdirSync(marks)) {
        const file = path.join(marks, name);
        try { if (Date.now() - statSync(file).mtimeMs > 7 * 86400000) unlinkSync(file); } catch {}
    }
    return first;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    let raw = "";
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", chunk => { raw += chunk; });
    process.stdin.on("end", () => {
        let output = {};
        try {
            const input = JSON.parse(raw || "{}");
            if (typedByUser(input) && input.transformedPrompt && firstInChat(input)) output = routedPrompt(input);
        } catch {}
        process.stdout.write(JSON.stringify(output));
    });
}
