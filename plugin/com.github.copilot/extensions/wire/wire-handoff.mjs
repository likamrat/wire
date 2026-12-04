// Hands a failed call the user picked in the WIRE panel to the WIRE agent in their
// current conversation. Only references travel: the agent re-reads the evidence from WIRE.
const BOOKMARK = /^interaction-bookmark-v1-[0-9a-f]{32}$/;
const ID = /^[A-Za-z0-9._:-]{1,300}$/;
const TOOL = /^[A-Za-z0-9_.:-]{1,100}$/;

function moment(value) {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return null;
    return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(date);
}

export function validateAsk(request) {
    const { interactionId, toolCallId, record, tool, startedAt } = request ?? {};
    if (!ID.test(interactionId ?? "") || (toolCallId && !ID.test(toolCallId)) || (record && !BOOKMARK.test(record))
        || (tool && !TOOL.test(tool)) || (startedAt && typeof startedAt !== "string")) return null;
    return { interactionId, toolCallId: toolCallId || null, record: record || null, tool: tool || null, when: startedAt ? moment(startedAt) : null };
}

export function askPrompts(ask) {
    const label = [ask.tool, ask.when].filter(Boolean).join(", ");
    return {
        displayPrompt: `Debug this failed Work IQ call${label ? `: ${label}` : ""}`,
        prompt: [
            "Debug this failed Work IQ call that I'm looking at in the WIRE panel.",
            `interactionId: ${ask.interactionId}`,
            ...(ask.toolCallId ? [`toolCallId: ${ask.toolCallId}`] : []),
            ...(ask.record ? [`WIRE view: /request?record=${ask.record}`] : []),
            "It's already open beside this chat, so don't open the WIRE canvas again.",
        ].join("\n"),
    };
}

export function createAgentHandoff({ session }) {
    async function selectWireAgent(current) {
        try {
            const { agents } = await current.rpc.agent.list();
            const wire = agents.find(agent => /(^|:)wire$/i.test(agent.name) || (agent.displayName === "WIRE" && /wire/i.test(agent.pluginId ?? "")));
            if (!wire) return false;
            await current.rpc.agent.select({ name: wire.name });
            return true;
        } catch {
            return false;
        }
    }
    return {
        async ask(request) {
            const ask = validateAsk(request);
            if (!ask) return { ok: false, message: "WIRE sent an unreadable request. Nothing was sent to chat." };
            const current = session();
            if (!current) return { ok: false, message: "Copilot isn't ready yet. Try again in a moment." };
            await selectWireAgent(current);
            await current.send(askPrompts(ask));
            return { ok: true };
        },
    };
}
