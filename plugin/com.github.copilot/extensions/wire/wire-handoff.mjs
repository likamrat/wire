// Hands the problems the user picked in the WIRE panel to the WIRE agent in their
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
    const { interactionId, record, calls = [] } = request ?? {};
    if (!ID.test(interactionId ?? "") || (record && !BOOKMARK.test(record)) || !Array.isArray(calls) || calls.length > 50) return null;
    const checked = [];
    for (const call of calls) {
        const { toolCallId, tool, startedAt, number } = call ?? {};
        if ((toolCallId && !ID.test(toolCallId)) || (tool && !TOOL.test(tool)) || (startedAt && typeof startedAt !== "string")
            || (number !== undefined && !(Number.isSafeInteger(number) && number > 0))) return null;
        checked.push({ toolCallId: toolCallId || null, tool: tool || null, when: startedAt ? moment(startedAt) : null, number: number ?? null });
    }
    return { interactionId, record: record || null, calls: checked };
}

export function askPrompts(ask) {
    const tools = [...new Set(ask.calls.map(call => call.tool).filter(Boolean))];
    const when = ask.calls.map(call => call.when).find(Boolean);
    const count = ask.calls.length;
    const what = count === 1 ? "the failed Work IQ call" : count ? `all ${count} problems` : "the problems";
    const label = [tools.join(", "), when].filter(Boolean).join(", ");
    return {
        displayPrompt: `Analyze ${what} on this WIRE card${label ? `: ${label}` : ""}`,
        prompt: [
            `Analyze ${what} on this WIRE card, all together in one answer. I'm looking at it in the WIRE panel.`,
            `interactionId: ${ask.interactionId}`,
            ...ask.calls.map(call => `- ${[call.number && `Call #${call.number}`, call.tool, call.toolCallId && `toolCallId ${call.toolCallId}`].filter(Boolean).join(" · ")}`),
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
