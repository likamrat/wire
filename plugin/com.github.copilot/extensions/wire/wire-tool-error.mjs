// How a failed WIRE tool call reads, for the model and for the person.
// Copilot shows a failed tool call's `error` in its tool details and hands `textResultForLlm` to the model; without `error` it
// shows the model's text, so the person read raw JSON. `error` says what happened, which tool or WIRE call, and what to do.
import manifest from "./extension.json" with { type: "json" };

const TITLES = new Map(manifest.tools.map(tool => [tool.name, tool.title]));
// A message that already tells the person what to do keeps its own step.
const HAS_STEP = /(?:^|[.;:!?]\s+)(?:ask|choose|open|close|wait|set|use|find|give|search|retry|try|add|remove|split|group|start|reopen|restart|pick|select)\b/i;
const NO_REASON = "WIRE couldn't answer this request.";
const START_WIRE = "Open WIRE so it starts again (the WIRE panel in Copilot, or WIRE from the Start menu), then ask again.";
const STEPS = {
    wire_unavailable: START_WIRE,
    wire_unreachable: START_WIRE,
    search_unavailable: "Use Search in the WIRE window, or ask again in a moment.",
    search_timeout: "Ask again in a moment, or search for a longer, more specific phrase.",
};
const WIRE_SIDE = /^(?:wire_|search_)/;
const AGAIN = "Ask again in a moment. If it keeps happening, reopen WIRE.";
const REPHRASE = "Rephrase what you asked and try again.";

const text = value => typeof value === "string" && value.trim() ? value.trim() : null;
const sentence = value => /[.!?)]$/.test(value) ? value : `${value}.`;

// What a failed call says, read once for both readers. A message that already gives a step keeps it.
function partsOf(error) {
    const code = text(error?.code), message = text(error?.message);
    const said = code ? message : null;
    const recorded = text(error?.recorded) ?? (code ? null : message);
    const ownStep = text(error?.next) ?? (said && HAS_STEP.test(said) ? null : undefined);
    const status = Number.isInteger(error?.status) && ![said, recorded].some(part => part?.includes(String(error.status))) ? `HTTP ${error.status}` : null;
    return { code, said, recorded, call: text(error?.call), ownStep, status };
}

// Plain words for Copilot's tool details.
export function failureText(tool, error) {
    const { code, said, recorded, call, ownStep, status } = partsOf(error);
    const next = ownStep === undefined ? STEPS[code] ?? (!code || WIRE_SIDE.test(code) ? AGAIN : REPHRASE) : ownStep;
    const title = TITLES.get(tool);
    return [
        `${title ? `${title} (${tool})` : tool} didn't finish.`,
        sentence(said ?? NO_REASON),
        recorded && `What WIRE recorded: ${sentence(recorded)}`,
        call && `WIRE call: ${call}.`,
        next && `What you can do: ${sentence(next)}`,
        (code || status) && `Error: ${[code, status].filter(Boolean).join(", ")}.`,
    ].filter(Boolean).join(" ");
}

// A failed call stays a failure: the model's JSON as before, the person's words in `error`.
export function failureResult(tool, error) {
    const { code, recorded, call, ownStep } = partsOf(error);
    const next = ownStep === undefined ? STEPS[code] : ownStep;
    return {
        textResultForLlm: JSON.stringify({ responseType: "error", message: code ? `${code}: ${error.message}` : NO_REASON,
            ...(recorded && { recorded }), ...(call && { call }), ...(next && { next }) }),
        resultType: "failure",
        error: failureText(tool, error),
    };
}