import { promptAuthorship } from "./prompt-authorship.mjs";

const number = new Intl.NumberFormat("en-US");
const kilobytes = new Intl.NumberFormat("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
export const characterCount = n => `${number.format(n)} ${n === 1 ? "character" : "characters"}`;
export const byteSize = n => n < 1000 ? `${number.format(n)} ${n === 1 ? "byte" : "bytes"}` : `${kilobytes.format(n / 1000)} kB`;

export function sizeLabel({ state, characters, bytes, typed }) {
    if (state === "automatic") return "No new message";
    if (state === "partial") return `At least ${characterCount(characters)}`;
    if (state === "measured" && typed === false) return "No typed text";
    if (state === "measured") return `${characterCount(characters)} (${bytes ? byteSize(bytes) : "empty message"})`;
    return "Not measured";
}

export function retainedPromptSize(prompt) {
    const { state, notice } = promptAuthorship.availability(prompt);
    if (state === "automatic") return { state, label: sizeLabel({ state }), notice };
    // The person typed nothing; the context the Copilot app added isn't their prompt.
    if (promptAuthorship.appContext(prompt)) {
        const size = { state: "measured", characters: 0, bytes: 0, typed: false };
        return { ...size, label: sizeLabel(size), notice: "Counts only what the person typed. They sent this without typed text; context the Copilot app added isn't included." };
    }
    const capture = promptAuthorship.capture(prompt);
    if (capture?.reason || capture?.conflict || typeof prompt?.text !== "string" || !["full", "partial"].includes(prompt.status)
        || prompt.status === "full" && !prompt.text.length && state !== "empty") {
        return { state: "unavailable", label: "Not measured", notice: notice ?? "The original prompt could not be verified." };
    }

    let characters = 0;
    for (const _ of prompt.text) characters++;
    const bytes = Buffer.byteLength(prompt.text, "utf8");
    const size = { state: prompt.status === "partial" ? "partial" : "measured", characters, bytes };
    return { ...size, label: sizeLabel(size), notice: size.state === "partial" ? "Only part of the original prompt was retained."
        : "Counts the original prompt, including spaces and Markdown. Attachments and text added by the host aren't included." };
}

export function promptSizeMembers(records) {
    const groups = new Map();
    for (const record of records) {
        if (record.recordKind === "native-conversation") continue;
        const key = promptAuthorship.interactionIdentity(record);
        const actor = promptAuthorship.read(record.userPrompt).actor;
        const prior = groups.get(key);
        if (!prior) groups.set(key, { key, actor, scenarioId: record.scenarioId, size: retainedPromptSize(record.userPrompt), prompt: record.userPrompt });
        else {
            if (prior.actor !== actor) prior.actor = "unknown";
            if (prior.prompt?.text !== record.userPrompt?.text || prior.prompt?.status !== record.userPrompt?.status
                || prior.size.state !== retainedPromptSize(record.userPrompt).state) {
                prior.size = { state: "unavailable", label: "Not measured", notice: "Saved copies disagree about the original prompt." };
            }
        }
    }
    return [...groups.values()].map(({ prompt, ...member }) => member);
}

// Standard median of ascending values: the middle value, or the rounded mean of the two middle values.
export const standardMedian = sorted => !sorted.length ? null : sorted.length % 2 ? sorted[(sorted.length - 1) / 2]
    : Math.round((sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2);

// Saved reports re-read their median with the original lower-middle rule; only live readings opt into the standard median.
export function promptSizeStats(sizes, { standard = false } = {}) {
    const measured = sizes.filter(s => s.state === "measured");
    const stats = key => {
        const values = measured.map(size => size[key]).sort((a, b) => a - b);
        const median = standard ? standardMedian(values) : values[Math.ceil(values.length / 2) - 1] ?? null;
        return { median, p95: values.length < 2 ? null : values[Math.ceil(values.length * .95) - 1],
            smaller: values.filter(n => n < median).length, larger: values.filter(n => n > median).length };
    };
    return { eligible: sizes.length, measured: measured.length, partial: sizes.filter(s => s.state === "partial").length,
        automatic: sizes.filter(s => s.state === "automatic").length, unavailable: sizes.filter(s => s.state === "unavailable").length,
        bytes: stats("bytes"), characters: stats("characters") };
}
