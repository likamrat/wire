// Keeps a completion summary from standing in for a missing answer. When a WIRE result this turn asked for a
// chart and no reply since has drawn one (or a table, where charts can't render), the first task_complete is
// sent back with what's missing. Only once per question, so the agent can always finish.
const DRAWN = /```chart\b|^\s*\|[\s:|-]*-{3}/m;

export function createCompletionGuard() {
    let chartAsked = false, drawn = false, refused = false;
    return {
        // A new question starts a new turn.
        userMessage() { chartAsked = drawn = refused = false; },
        assistantMessage(content) { if (typeof content === "string" && DRAWN.test(content)) drawn = true; },
        // The JSON a WIRE tool returned to the model.
        toolResult(text) {
            try { if (JSON.parse(text)?.chart) { chartAsked = true; drawn = false; } } catch {}
        },
        preToolUse({ toolName, toolArgs }) {
            if (toolName !== "task_complete" || !chartAsked || drawn || refused) return undefined;
            refused = true;
            const claims = /\bchart|donut|graph|table above\b/i.test(JSON.stringify(toolArgs ?? ""));
            return {
                permissionDecision: "deny",
                permissionDecisionReason: `Not yet: your reply has no chart block${claims ? ", but this summary says it does" : ""}. `
                    + "Write the full answer as a reply first: the reading in the first line, the highlights, the chart exactly as the WIRE result's `chart` asks, "
                    + "what WIRE can't show, and the result's suggestions as prompts. Then call task_complete again with a one-line pointer to that reply, claiming nothing it doesn't contain.",
            };
        },
    };
}
