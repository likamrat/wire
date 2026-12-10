// The WIRE plugin's prompt hook where PowerShell isn't the shell (macOS, Linux): a question WIRE answers gets a short routing note
// added to the model's copy of it (userPromptTransformed); the prompt the user sees is unchanged and any other question passes
// through untouched. Same rules as route-to-wire.ps1, from routes.json.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const { routes } = JSON.parse(readFileSync(new URL("./routes.json", import.meta.url), "utf8"));

export function routedPrompt(input) {
    const prompt = typeof input?.prompt === "string" ? input.prompt : "";
    const content = typeof input?.transformedPrompt === "string" ? input.transformedPrompt : "";
    const route = routes.find(item => new RegExp(item.pattern, "i").test(prompt));
    return route && content ? { modifiedTransformedPrompt: `${content}\n\n${route.note}` } : {};
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    let raw = "";
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", chunk => { raw += chunk; });
    process.stdin.on("end", () => {
        let output = {};
        try { output = routedPrompt(JSON.parse(raw || "{}")); } catch {}
        process.stdout.write(JSON.stringify(output));
    });
}
