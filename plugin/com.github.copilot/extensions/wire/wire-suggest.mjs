// A few prompts to try, for "What can you do?": built from the user's last 30 days when WIRE is running and has visible
// activity (their most-used tool, the tool that failed most); prompts for recorded activity in general when WIRE is running but
// busy, slow or hiding activity; generic ones only when WIRE isn't running or has no activity. Every prompt is one the WIRE agent
// answers. Never starts or sets up WIRE: a capability question isn't a reason to.
import { readFileSync } from "node:fs";

const GENERIC = [
    "Did any of my Work IQ calls fail this week?",
    "Which Work IQ tools did I use most last week?",
    "Which of my recent Work IQ failures would make good eval cases?",
    "Make me a slide deck of my Work IQ findings for last month.",
];
// Prompts for a running WIRE whose activity couldn't be read just now (busy with another question, or slow): they suit a computer
// with recorded activity without naming a tool, so a busy WIRE never looks like a fresh one.
const ACTIVE = [
    "Which Work IQ tools did I use most in the last 30 days?",
    "Why did my Work IQ calls fail in the last 30 days?",
    "Which of my Work IQ failures from the last 30 days would make good eval cases?",
    "Make me a slide deck of my Work IQ findings for the last 30 days.",
];
const TOOL = /^[a-z0-9][a-z0-9_.-]{0,60}$/i;
const WAIT_MS = 8000, RETRY_MS = 1000;
const UNREAD = Symbol("unread");

// What WIRE can and can't do, as the WIRE agent's own instructions list it: one text for the WIRE agent and for any chat that
// answers with WIRE's tools without it.
export function capabilitiesFrom(agent) {
    const section = /^## "What can you do\?"\n([\s\S]*?)(?=^## )/m.exec(String(agent ?? "").replaceAll("\r\n", "\n"))?.[1] ?? "";
    const lines = section.split("\n"), start = lines.findIndex(line => line.startsWith("I answer questions"));
    if (start < 0) return null;
    const list = [];
    for (const line of lines.slice(start + 1)) {
        if (line.startsWith("- ")) list.push(line);
        else if (list.length) break;
    }
    return list.length ? [lines[start], "", ...list].join("\n") : null;
}
let capabilities;
const capabilitiesBlock = () => capabilities === undefined
    ? (capabilities = (() => { try { return capabilitiesFrom(readFileSync(new URL("../../agents/wire.agent.md", import.meta.url), "utf8")); } catch { return null; } })())
    : capabilities;

export function promptsFrom(result) {
    // Hidden activity leaves only a visible-only summary: no tool is named from it.
    const groups = (result?.visibleOnly ? [] : result?.groups ?? []).filter(group => TOOL.test(group?.label ?? "") && group.calls > 0);
    if (!groups.length) return null;
    const failed = groups.filter(group => group.failed > 0).sort((a, b) => b.failed - a.failed)[0]?.label;
    // Two prompts about two tools: the most-used one other than the tool that failed most, when there's another.
    const used = [...groups].sort((a, b) => b.calls - a.calls).find(group => group.label !== failed)?.label ?? groups[0].label;
    return [
        `How did my ${used} calls go over the last 30 days?`,
        failed ? `Why did my ${failed} calls fail in the last 30 days?` : "Did any of my Work IQ calls fail this month?",
        // Always one about eval cases: from the user's own failures when they have some.
        failed ? "Which of my Work IQ failures from the last 30 days would make good eval cases?" : GENERIC[2],
        "Make me a slide deck of my Work IQ findings for the last 30 days.",
    ];
}

// The last 30 days by tool, tried twice: a WIRE answering another question can refuse or miss the first try.
async function readActivity(evidence, waitMs, retryMs) {
    for (let attempt = 0; attempt < 2; attempt++) {
        if (attempt) await new Promise(resolve => setTimeout(resolve, retryMs).unref?.());
        try {
            const result = await Promise.race([evidence.query({ days: 30, groupBy: "tool" }), new Promise(resolve => setTimeout(() => resolve(UNREAD), waitMs).unref?.())]);
            if (result && result !== UNREAD && typeof result === "object") return result;
        } catch {}
    }
    return UNREAD;
}

export async function suggestPrompts({ running, evidence, waitMs = WAIT_MS, retryMs = RETRY_MS }) {
    let prompts = GENERIC, basedOn = null;
    // Fresh-computer prompts only when WIRE isn't running or truly has no activity in the period.
    if (await Promise.resolve().then(running).catch(() => null)) {
        const result = await readActivity(evidence, waitMs, retryMs);
        const calls = result === UNREAD ? null : result.visibleOnly?.totals?.calls ?? result.totals?.calls ?? (result.groups ?? []).reduce((sum, group) => sum + (group?.calls ?? 0), 0);
        const personal = result === UNREAD ? null : promptsFrom(result);
        if (personal) { prompts = personal; basedOn = "your Work IQ activity in the last 30 days"; }
        else if (result === UNREAD || calls > 0) prompts = ACTIVE;
    }
    const capabilities = capabilitiesBlock();
    return {
        responseType: "value",
        basedOn,
        prompts,
        closingSentence: `${prompts.length} Work IQ prompts are ready to try.`,
        ...(capabilities ? { capabilitiesBlock: capabilities } : {}),
        promptsBlock: ["**Try asking:**", ...prompts.map(prompt => `- "${prompt}"`)].join("\n"),
        choices: {
            files: "The first three prompts are read-only in WIRE; the fourth saves a slide deck. The Copilot app automatically saves charts it displays, so ask for text only to avoid chart files.",
            frequency: `Use the ${prompts === GENERIC ? "second" : "first"} prompt for call counts, or Trends over time to see how often calls happened in each period.`,
            repeats: "In WIRE, 'tried again' means the same tool and operation ran later in the same chat, not that the caller's intent is known.",
        },
        answer: capabilities
            ? "Post `capabilitiesBlock` as written, then `promptsBlock` as written, as the last part of your reply. Only if asked to help choose, insert the relevant advice from `choices` between them. Never run an example or claim how it was chosen."
            : "Post `promptsBlock` as written, as the last part of your reply, after the list of what you can do and any requested advice from `choices`. Never run an example or claim how it was chosen.",
    };
}
