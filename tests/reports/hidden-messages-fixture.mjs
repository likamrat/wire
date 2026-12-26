import { extractScenarios, STEERING_FOLLOW_UP } from "../../lib/history.mjs";

export const markers = { prompt: "INVENTED_HIDDEN_PROMPT", steering: "INVENTED_HIDDEN_ADDITION", question: "INVENTED_HIDDEN_QUESTION", error: "INVENTED_HIDDEN_ERROR" };
// One chat: a failed request, the request someone hides (with an addition while it ran), then an ordinary one.
// Without a failure, the report has no error messages, so newer activity alone doesn't clear it.
export function hiddenChat({ failed = true } = {}) {
    const at = second => `2026-10-02T09:00:${String(second).padStart(2, "0")}.000Z`;
    const prompt = (id, second, content, extra = {}) => ({ id, timestamp: at(second), type: "user.message", data: { content, source: "user", messageId: id, ...extra } });
    const call = (id, second, tool, args, error) => [
        { id: `start-${id}`, timestamp: at(second), type: "tool.execution_start", data: { toolName: `workiq-${tool}`, toolCallId: id, arguments: args } },
        { id: `end-${id}`, timestamp: at(second + 1), type: "tool.execution_complete", data: { toolCallId: id, success: !(failed && error), ...(failed && error ? { error: { code: "failure", message: error } } : {}) } }];
    const events = [prompt("first", 0, "Read the handoff notes."), ...call("first-call", 1, "fetch", { entityUrls: ["/me/drive/root/children"] }, "The mail service is unavailable."),
        prompt("second", 5, markers.prompt), ...call("second-call", 6, "ask", { question: markers.question }, markers.error),
        prompt("addition", 8, markers.steering),
        prompt("third", 12, "Check the room booking."), ...call("third-call", 13, "fetch", { entityUrls: ["/me/drive/root/children"] })];
    const { scenarios } = extractScenarios(events, { sessionId: "invented-chat", name: "Handoff", projectId: "invented", project: "Invented" }, at(0), at(59));
    const [a, h, c] = scenarios;
    // As WIRE keeps a message sent while the second request ran.
    h.followUpPrompts = [{ ...h.userPrompt, sourceEventId: "addition", sourceTimestamp: at(8), text: markers.steering,
        association: STEERING_FOLLOW_UP }, ...h.followUpPrompts.filter(p => p.sourceEventId === "third")];
    return [a, h, c];
}
