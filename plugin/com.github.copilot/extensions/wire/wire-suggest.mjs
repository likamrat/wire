// A few prompts to try, for "What can you do?": built from the user's last 30 days when WIRE is running and has visible
// activity (their most-used tool, the tool that failed most), otherwise generic. Every prompt is one the WIRE agent answers.
// Never starts or sets up WIRE: a capability question isn't a reason to, so a WIRE that isn't running gets the generic prompts.
const GENERIC = [
    "Did any of my Work IQ calls fail this week?",
    "Which Work IQ tools did I use most last week?",
    "Which of my recent Work IQ failures would make good eval cases?",
    "Make me a slide deck of my Work IQ findings for last month.",
];
const TOOL = /^[a-z0-9][a-z0-9_.-]{0,60}$/i;
const WAIT_MS = 8000;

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

export async function suggestPrompts({ running, evidence, waitMs = WAIT_MS }) {
    let prompts = null;
    try {
        if (await running()) {
            const result = await Promise.race([evidence.query({ days: 30, groupBy: "tool" }), new Promise(resolve => setTimeout(resolve, waitMs).unref?.())]);
            prompts = promptsFrom(result);
        }
    } catch {}
    const personal = Boolean(prompts);
    prompts ??= GENERIC;
    return {
        responseType: "value",
        basedOn: personal ? "your Work IQ activity in the last 30 days" : null,
        prompts,
        promptsBlock: ["**Try asking:**", ...prompts.map(prompt => `- "${prompt}"`)].join("\n"),
        answer: "Post `promptsBlock` as written, as the last part of your reply, after the list of what you can do. Add no line about how the prompts were chosen.",
    };
}
