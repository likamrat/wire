import { promptAuthorship } from "./prompt-authorship.mjs";
import { byteSize, sizeLabel, promptSizeMembers, promptSizeStats } from "./prompt-size.mjs";

const actors = { user: "Human", agent: "Agent", unknown: "Sender unclear" };

// Keep only sizes and report-local membership. Never freeze source IDs or text here.
export function freezePromptSizes(records, copies) {
    if (!records.length) return null;
    const members = new Map(promptSizeMembers(records).map(m => [m.key, m]));
    const owners = new Map();
    const byRecord = {};
    for (const [i, record] of records.entries()) {
        const key = promptAuthorship.interactionIdentity(record), { actor, size } = members.get(key);
        const ref = copies[i].scenarioId;
        if (!owners.has(key)) owners.set(key, ref);
        byRecord[ref] = { origin: owners.get(key), actor, state: size.state,
            ...(size.characters === undefined ? {} : { characters: size.characters, bytes: size.bytes }) };
    }
    return { version: 1, byRecord };
}

export function validateFrozenSizes(snapshot) {
    const facts = snapshot.promptSizeFacts;
    if ((snapshot.presentation?.promptSizeVersion === 1) !== (facts !== undefined))
        throw new TypeError("The original prompt sizes and report presentation do not match.");
    if (facts === undefined) return;
    const records = snapshot.records.filter(r => r.recordKind !== "native-conversation");
    const byRecord = facts?.byRecord;
    const fail = () => { throw new TypeError("Unsupported or inconsistent frozen original prompt sizes."); };
    if (facts?.version !== 1 || Object.keys(facts).length !== 2 || !byRecord || typeof byRecord !== "object"
        || Array.isArray(byRecord) || Object.keys(byRecord).length !== records.length) fail();
    for (const record of records) {
        const s = byRecord[record.scenarioId];
        if (!s || !Object.hasOwn(actors, s.actor) || !["measured", "partial", "automatic", "unavailable"].includes(s.state)
            || typeof s.origin !== "string" || !Object.hasOwn(byRecord, s.origin)) fail();
        const owner = byRecord[s.origin], sized = ["measured", "partial"].includes(s.state);
        if (Object.keys(s).length !== (sized ? 5 : 3) || owner.origin !== s.origin || owner.actor !== s.actor || owner.state !== s.state
            || sized && (!Number.isSafeInteger(s.characters) || s.characters < 0 || !Number.isSafeInteger(s.bytes)
                || s.bytes < s.characters || s.bytes > s.characters * 4 || owner.bytes !== s.bytes || owner.characters !== s.characters)) fail();
    }
}

export function originalSizeLine(snapshot, record) {
    const s = snapshot?.promptSizeFacts?.byRecord[record.scenarioId];
    if (!s) return "";
    const omitted = snapshot.promptMode === "none" || record.prompts?.find(p => p.kind === "origin")?.omitted;
    const label = sizeLabel(s);
    return omitted && s.state === "measured" && s.bytes ? `The words aren't shown, but the prompt was ${label} long.`
        : `Original prompt size: ${label}`;
}

const scope = "Sizes describe the original prompt when this report was prepared, not the masked or edited copy. Partial and missing text and continuations without a new message stay out of the median.";
const omittedNote = "Prompt text is left out of this report";
function tableRows(snapshot) {
    const refs = snapshot.promptSizeFacts.byRecord;
    const cohorts = snapshot.periodComparison ? Object.entries(snapshot.periodComparison.periods).map(([id, side]) =>
        [id === "baseline" ? "Baseline" : "Selected", side.scenarioRefs]) : [["", Object.keys(refs)]];
    return cohorts.flatMap(([period, ids]) => {
        const members = [...new Set(ids.map(id => refs[id]?.origin).filter(Boolean))].map(id => refs[id]);
        // Under the two-sender rule a prompt WIRE couldn't read a sender for is a WIRE problem, named below the table, not an author row.
        return Object.entries(actors).filter(([id]) => id !== "unknown" || snapshot.presentation?.senderVersion !== 1).map(([id, name]) => {
            const s = promptSizeStats(members.filter(m => m.actor === id));
            const cell = n => n === null ? "–" : byteSize(n);
            return [[period, name].filter(Boolean).join(": "), cell(s.bytes.median), cell(s.bytes.p95), `${s.measured} of ${s.eligible} measured`];
        });
    });
}
const columns = ["Prompt author", "Median size", "95th percentile", "Coverage"];
function unreadNote(snapshot) {
    if (snapshot.presentation?.senderVersion !== 1) return "";
    const unread = new Set(Object.values(snapshot.promptSizeFacts.byRecord).filter(s => s.actor === "unknown").map(s => s.origin)).size;
    return unread ? `WIRE couldn't read who sent ${unread.toLocaleString("en-US")} ${unread === 1 ? "prompt" : "prompts"}, so ${unread === 1 ? "it isn't" : "they aren't"} in this table. This is a problem in WIRE, not your data.` : "";
}
function interactionLines(snapshot) {
    return snapshot.reportPopulation ? [] : snapshot.records.filter(r => r.recordKind !== "native-conversation")
        .map((r, i) => `Interaction ${i + 1}: ${originalSizeLine(snapshot, r)}`);
}
export function sizesHtml(snapshot) {
    if (!snapshot?.promptSizeFacts) return "";
    const lines = interactionLines(snapshot);
    const body = tableRows(snapshot).map(([name,...cells]) => `<tr><th scope="row">${name}</th>${cells.map((c,i) =>
        `<td class="report-numeric" data-label="${columns[i+1]}">${c}</td>`).join("")}</tr>`).join("");
    return `<section id="prompt-size"><h2>Prompt size</h2>${snapshot.promptMode === "none" ? `<p><strong>${omittedNote}</strong></p>` : ""}<p>${scope}</p><div class="table-wrap" role="region" tabindex="0" aria-label="Prompt size table"><table class="native-table" aria-label="Original prompt sizes by author"><thead><tr>${columns.map(c => `<th scope="col">${c}</th>`).join("")}</tr></thead><tbody>${body}</tbody></table></div>${unreadNote(snapshot) ? `<p>${unreadNote(snapshot)}</p>` : ""}${lines.length ? `<h3>Original prompt sizes by interaction</h3><ul>${lines.map(line => `<li>${line}</li>`).join("")}</ul>` : ""}</section>`;
}
export function sizesMarkdown(snapshot) {
    if (!snapshot?.promptSizeFacts) return [];
    return ["## Prompt size", "", ...(snapshot.promptMode === "none" ? [`**${omittedNote}**`, ""] : []),
        scope, "", `| ${columns.join(" | ")} |`, "|---|---:|---:|---|", ...tableRows(snapshot).map(row => `| ${row.join(" | ")} |`), "",
        ...(unreadNote(snapshot) ? [unreadNote(snapshot), ""] : []),
        ...interactionLines(snapshot).map(line => `- ${line}`), ""];
}
