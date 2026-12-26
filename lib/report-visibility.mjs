import { createHmac } from "node:crypto";
import { assessmentRef } from "./assessment-read-model.mjs";
import { buildExportCatalog } from "./export-selection.mjs";
import { chatOrigin } from "./retained-population.mjs";
import { BoardError, mergeEvidenceWithState } from "./store.mjs";
import { HOST_DELIVERED_FOLLOW_UP, NEXT_MESSAGE, STEERING_FOLLOW_UP } from "./history.mjs";

// Hiding is kept in the browser, so every browser report request declares what it hides. A missing or unreadable
// declaration refuses the request; it never means nothing is hidden.
const CARD = /^card-[a-f0-9]{32}$/;
const HOSTS = ["copilot-app", "copilot-app-chat"];
const REMEMBERED = 20000;
export const VISIBILITY_CHANGED = "report_visibility_changed", VISIBILITY_UNAVAILABLE = "report_visibility_unavailable";
const refusal = (code, message) => Object.assign(new BoardError(message, 409), { code });
const HIDDEN_INTERACTION = "This preview could show a hidden interaction. Restore it in Analyze or choose other interactions. Your selection hasn’t changed.";
export const visibilityChangedError = () => refusal(VISIBILITY_CHANGED,
    "What's hidden in Analyze affects this report, so this preview can't be used. No report was saved. Prepare it again.");
export const isVisibilityRefusal = error => [VISIBILITY_CHANGED, VISIBILITY_UNAVAILABLE].includes(error?.code);

export function cardVisibilityRef(state, record) {
    return assessmentRef(state, "card", [record.sourceHost ?? null, record.sourceSessionId ?? null,
        record.userPrompt?.sourceEventId ?? null, record.scenarioId]);
}

export function declaredHidden(value) {
    if (!value || Object.getPrototypeOf(value) !== Object.prototype || Object.keys(value).sort().join() !== "hidden,source,version"
        || value.version !== 1 || value.source !== null && typeof value.source !== "string"
        || !Array.isArray(value.hidden) || value.hidden.some(ref => typeof ref !== "string" || !CARD.test(ref))) {
        throw refusal(VISIBILITY_UNAVAILABLE, "WIRE couldn't check which interactions you've hidden, so this report wasn't prepared or saved. Reload this page, then try again.");
    }
    return { source: value.source, refs: new Set(value.hidden) };
}

export function assertVisibilitySource(declared, source) {
    if (declared.source !== source) {
        throw refusal(VISIBILITY_UNAVAILABLE, "WIRE couldn't confirm that the hidden interactions belong to the current account, so this report wasn't prepared or saved. Refresh your activity, then try again.");
    }
}

const continuesRequest = prompt => [STEERING_FOLLOW_UP, HOST_DELIVERED_FOLLOW_UP].includes(prompt?.association);
const instant = value => typeof value === "string" && Number.isFinite(Date.parse(value)) ? Date.parse(value) : null;
const eventId = prompt => typeof prompt?.sourceEventId === "string" && prompt.sourceEventId ? prompt.sourceEventId : null;
// The messages an interaction can own: its prompt and additions. A copy of the chat's next message is only stored
// with it. Without a recorded reason, ownership stays possible rather than established.
const messagesOf = record => [{ message: record.userPrompt, owned: true }, ...(record.followUpPrompts ?? [])
    .filter(prompt => prompt.association !== NEXT_MESSAGE).map(message => ({ message, owned: continuesRequest(message) }))];
export const trustedId = prompt => eventId(prompt) !== null && !prompt.capture?.conflict && prompt.capture?.reason !== "ambiguous-link";
const words = prompt => typeof prompt?.text === "string" ? prompt.text.normalize("NFC").replace(/\s+/g, " ").trim() : "";
// A part can come from anywhere in the original, with gaps marked by an ellipsis.
function isPartOf(part, whole) {
    let from = 0;
    const pieces = part.split(/\s*(?:\u2026|\.{3})\s*/).filter(Boolean);
    return pieces.length > 0 && pieces.every(piece => {
        const at = whole.indexOf(piece, from);
        from = at + piece.length;
        return at >= 0;
    });
}
// Whether two records of a message in one chat are the same message: by ID, by matching complete text and recorded
// time, possibly, or not. Similar text, shared words or a shared time alone are never enough.
export function matchMessage(copy, other) {
    const left = eventId(copy), right = eventId(other);
    if (left !== null && left === right) return "id";
    if (trustedId(copy) && trustedId(other)) return null;
    const a = words(copy), b = words(other), at = instant(copy?.sourceTimestamp), sameTime = at !== null && at === instant(other?.sourceTimestamp);
    if (!a || !b) return null;
    const partial = [copy, other].map(prompt => prompt.status === "partial");
    if (a === b) return sameTime && !partial.includes(true) ? "match" : "unsure";
    return partial[0] && isPartOf(a, b) || partial[1] && isPartOf(b, a) || partial[0] && partial[1] && sameTime ? "unsure" : null;
}
// Candidates are { kind, owned, hidden }. Null keeps the message; "hidden" and "unsure" leave it out. A visible owner
// keeps it only when its evidence is stronger than any hidden interaction's.
function hiddenOwnership(candidates, { continues = false, identified = false } = {}) {
    const level = { unsure: 1, match: 2, id: 3 };
    let visible = continues ? identified ? 3 : 2 : 0, hidden = 0, established = false;
    for (const item of candidates) {
        if (!item.kind) continue;
        const strength = item.owned ? level[item.kind] : item.kind === "id" ? 2.5 : 1;
        if (!item.hidden) { if (item.owned) visible = Math.max(visible, strength); continue; }
        if (strength > hidden) { hidden = strength; established = false; }
        if (strength === hidden && item.owned && strength > 1) established = true;
    }
    if (!hidden || visible > 1 && visible > hidden) return null;
    return established && visible < hidden ? "hidden" : "unsure";
}

// Which interactions each kept later message belongs to, in current activity and in the evidence a preview was prepared
// from. `established` remembers earlier answers for this WIRE process, as opaque references only, so a message doesn't
// lose its owner because that interaction later disappeared.
export function reportVisibility(states, hidden, established = new Map()) {
    const [state] = states, chats = new Map(), versions = states.map(mergeEvidenceWithState);
    const isHidden = refs => refs.some(ref => hidden.has(ref));
    function chatOf(record) {
        const id = record.sourceSessionId || null;
        if (chats.has(id)) return chats.get(id);
        const records = versions.map(items => items.filter(item => (item.sourceSessionId || null) === id));
        const members = new Map(records.flat().toReversed().map(item => [item.scenarioId, item]));
        const own = new Map([...members].map(([scenarioId, item]) => [scenarioId, cardVisibilityRef(state, item)]));
        // The page hides a duplicate under its canonical interaction, so either reference counts.
        const refs = new Map([...own].map(([scenarioId, ref]) => [scenarioId, new Set([ref])]));
        const { requests } = buildExportCatalog([...members.values()]);
        for (const request of requests) for (const alias of request.aliases) refs.get(alias)?.add(own.get(request.scenarioId));
        const messages = records.flat().flatMap(item => messagesOf(item).filter(entry => entry.message)
            .map(entry => ({ ...entry, scenarioId: item.scenarioId, origin: chatOrigin(item) })));
        const chat = { members, own, refs, requests, messages };
        chats.set(id, chat);
        return chat;
    }
    function interactionRefs(record) {
        const { own, refs, requests } = chatOf(record);
        const aliases = requests.find(request => request.aliases.includes(record.scenarioId))?.aliases ?? [];
        return [...new Set([cardVisibilityRef(state, record), ...refs.get(record.scenarioId) ?? [], ...aliases.map(id => own.get(id))])];
    }
    // The fingerprint names a message without keeping its text.
    const fingerprint = (record, message) => createHmac("sha256", state.pseudonymKey).update(JSON.stringify(["report-message-v1",
        record.sourceSessionId ?? null, record.scenarioId, message.sourceEventId ?? null, message.sourceTimestamp ?? null, message.text ?? null])).digest("hex");
    function owners(record, message) {
        const chat = chatOf(record), origin = chatOrigin(record), found = new Map();
        for (const entry of chat.messages) {
            if (entry.scenarioId === record.scenarioId || origin !== null && entry.origin !== null && origin !== entry.origin) continue;
            // Without a chat identity nothing can be established, only suspected.
            const matched = matchMessage(message, entry.message), kind = matched && !record.sourceSessionId ? "unsure" : matched;
            if (!kind) continue;
            const strength = ["unsure", "match", "id"].indexOf(kind) * 2 + Number(entry.owned), prior = found.get(entry.scenarioId);
            if (!prior || strength > prior.strength) found.set(entry.scenarioId, { kind, owned: entry.owned, strength, refs: [...chat.refs.get(entry.scenarioId)] });
        }
        const id = fingerprint(record, message), known = established.get(id) ?? new Map();
        for (const [scenarioId, owner] of found) known.set(scenarioId, owner);
        if (known.size) {
            established.delete(id); established.set(id, known);
            if (established.size > REMEMBERED) established.delete(established.keys().next().value);
        }
        const result = [...found.values(), ...[...known].filter(([scenarioId]) => !chat.members.has(scenarioId)).map(([, owner]) => owner)];
        // A collected interaction's reference follows from its chat and message, so this also names one not in this read.
        if (record.sourceSessionId && message.sourceEventId) {
            const refs = [...new Set([record.sourceHost ?? null, ...HOSTS])].map(sourceHost => cardVisibilityRef(state, { sourceHost,
                sourceSessionId: record.sourceSessionId, userPrompt: message, scenarioId: `history-${record.sourceSessionId}-${message.sourceEventId}` }));
            for (const ref of refs) if (!result.some(owner => owner.refs.includes(ref))) result.push({ kind: "id", owned: true, refs: [ref], absent: true });
        }
        return result;
    }
    function copy(record, message, index) {
        const known = owners(record, message), own = { continues: continuesRequest(message), identified: trustedId(message) };
        // An interaction that isn't there says nothing unless it's hidden.
        const decide = also => hiddenOwnership(known.map(owner => ({ ...owner, hidden: isHidden(owner.refs) || owner === also }))
            .filter(owner => owner.hidden || !owner.absent), own);
        const left = decide();
        const refs = known.filter(owner => left ? isHidden(owner.refs) : decide(owner)).flatMap(owner => owner.refs);
        // A visible owner settles whose message this is only on the strongest evidence the message can have. Otherwise a
        // hidden interaction WIRE doesn't have yet could still turn out to own it.
        const settled = own.continues && own.identified || known.some(owner => owner.owned && !owner.absent && !isHidden(owner.refs)
            && owner.kind === (eventId(message) === null ? "match" : "id"));
        return { scenarioId: record.scenarioId, index, key: withheldKey(record, index), left,
            refs: [...new Set(refs)], unsettled: !left && !settled && Boolean(message.text) };
    }
    return {
        interactionRefs,
        assertVisible(selected) {
            if (hidden.size && selected.some(record => isHidden(interactionRefs(record)))) throw refusal(VISIBILITY_CHANGED, HIDDEN_INTERACTION);
        },
        copies: selected => selected.flatMap(record => (record.followUpPrompts ?? []).map((message, index) => copy(record, message, index))),
    };
}

export const withheldKey = (record, index) => `${record.scenarioId}:${index}`;

export function withholdCopies(selected, withheld) {
    if (!withheld?.size) return selected;
    return selected.map(record => (record.followUpPrompts ?? []).some((_, index) => withheld.has(withheldKey(record, index)))
        ? { ...record, followUpPrompts: record.followUpPrompts.map((message, index) => withheld.has(withheldKey(record, index))
            ? { status: "unavailable", text: null, reportLeftOut: true } : message) } : record);
}
