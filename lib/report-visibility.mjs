import { assessmentRef } from "./assessment-read-model.mjs";
import { buildExportCatalog } from "./export-selection.mjs";
import { retainedMessageRelation } from "./history.mjs";
import { chatOrigin } from "./retained-population.mjs";
import { BoardError, mergeEvidenceWithState } from "./store.mjs";

// Hiding is kept in the browser, so every browser report request declares what it hides. A missing or unreadable
// declaration refuses the request; it never means nothing is hidden.
const CARD = /^card-[a-f0-9]{32}$/;
const HOSTS = ["copilot-app", "copilot-app-chat"];
const HIDDEN_INTERACTION = "This preview could show a hidden interaction. Restore it in Analyze or choose other interactions. Your selection hasn’t changed.";
const eventId = message => typeof message?.sourceEventId === "string" && message.sourceEventId ? message.sourceEventId : null;
const words = message => typeof message?.text === "string" ? message.text.replace(/\s+/g, " ").trim() : "";
const conflict = message => new BoardError(message, 409);

export function cardVisibilityRef(state, record) {
    return assessmentRef(state, "card", [record.sourceHost ?? null, record.sourceSessionId ?? null,
        record.userPrompt?.sourceEventId ?? null, record.scenarioId]);
}

export function declaredHidden(value) {
    if (!value || Object.getPrototypeOf(value) !== Object.prototype || Object.keys(value).sort().join() !== "hidden,source,version"
        || value.version !== 1 || value.source !== null && typeof value.source !== "string"
        || !Array.isArray(value.hidden) || value.hidden.some(ref => typeof ref !== "string" || !CARD.test(ref))) {
        throw conflict("WIRE couldn't check which interactions you've hidden, so this report wasn't prepared or saved. Reload this page, then try again.");
    }
    return { source: value.source, refs: new Set(value.hidden) };
}

export function assertVisibilitySource(declared, source) {
    if (declared.source !== source) {
        throw conflict("WIRE couldn't confirm that the hidden interactions belong to the current account, so this report wasn't prepared or saved. Refresh your activity, then try again.");
    }
}

// Without a message ID on both copies, only clearly different complete text proves they aren't the same message.
function couldBeSame(left, right) {
    if (eventId(left) && eventId(right)) return eventId(left) === eventId(right);
    const a = words(left), b = words(right);
    if (left?.status !== "full" || right?.status !== "full" || !a || !b || a.includes(b) || b.includes(a)) return true;
    const at = Date.parse(left.sourceTimestamp);
    return Number.isFinite(at) && at === Date.parse(right.sourceTimestamp);
}

// `state` is current activity, not a preview's pinned copy: an interaction can be collected and hidden after a report is
// prepared.
export function reportVisibility(state, hidden) {
    const records = mergeEvidenceWithState(state), chats = new Map();
    let known;
    const isHidden = refs => [...refs].some(ref => hidden.has(ref));
    function chatOf(record) {
        const id = record.sourceSessionId ?? null;
        if (chats.has(id)) return chats.get(id);
        const members = records.filter(item => (item.sourceSessionId ?? null) === id);
        const own = new Map(members.map(item => [item.scenarioId, cardVisibilityRef(state, item)]));
        // The page hides a duplicate under its canonical interaction, so either reference counts.
        const refs = new Map([...own].map(([scenarioId, ref]) => [scenarioId, new Set([ref])]));
        const { requests } = buildExportCatalog(members);
        for (const request of requests) for (const alias of request.aliases) refs.get(alias)?.add(own.get(request.scenarioId));
        const chat = { members, own, refs, requests };
        chats.set(id, chat);
        return chat;
    }
    function interactionRefs(record) {
        const { own, refs, requests } = chatOf(record);
        const aliases = requests.find(request => request.aliases.includes(record.scenarioId))?.aliases ?? [];
        return new Set([cardVisibilityRef(state, record), ...refs.get(record.scenarioId) ?? [], ...aliases.map(id => own.get(id))]);
    }
    const unresolved = () => {
        known ??= new Set(records.map(record => cardVisibilityRef(state, record)));
        return [...hidden].some(ref => !known.has(ref));
    };
    const ownMessages = record => [record.userPrompt, ...(record.followUpPrompts ?? [])
        .filter(message => retainedMessageRelation(record.userPrompt, message) === "same-request")];
    // Which interactions a kept later message belongs to. Holding a copy of the next message isn't owning it, so a visible
    // interaction's own prompt stays when only a hidden interaction's copy repeats it.
    function copyOwners(record, message) {
        const { members, refs } = chatOf(record), id = eventId(message), found = new Set();
        const origin = chatOrigin(record);
        const others = members.filter(item => item.scenarioId !== record.scenarioId
            && (origin === null || chatOrigin(item) === null || chatOrigin(item) === origin));
        const add = item => { for (const ref of refs.get(item.scenarioId)) found.add(ref); };
        const holds = item => [item.userPrompt, ...item.followUpPrompts ?? []].some(other => other && couldBeSame(message, other));
        if (!id) {
            if (!words(message)) return { refs: found, uncertain: false };
            others.filter(holds).forEach(add);
            return { refs: found, uncertain: true };
        }
        // A collected interaction's reference follows from its chat and message, so this also names one not in this read.
        for (const sourceHost of new Set([record.sourceHost ?? null, ...HOSTS])) {
            found.add(cardVisibilityRef(state, { sourceHost, sourceSessionId: record.sourceSessionId,
                userPrompt: { sourceEventId: id }, scenarioId: `history-${record.sourceSessionId}-${id}` }));
        }
        const owners = others.filter(item => ownMessages(item).some(other => eventId(other) === id));
        if (owners.length) owners.forEach(add);
        else if (!ownMessages(record).some(other => eventId(other) === id)) others.filter(holds).forEach(add);
        return { refs: found, uncertain: false };
    }
    return {
        interactionRefs,
        assertVisible(selected) {
            if (hidden.size && selected.some(record => isHidden(interactionRefs(record)))) throw conflict(HIDDEN_INTERACTION);
        },
        copies: selected => selected.flatMap(record => (record.followUpPrompts ?? []).map((message, index) => {
            const { refs, uncertain } = copyOwners(record, message);
            return { scenarioId: record.scenarioId, index, key: withheldKey(record, index), refs: [...refs], uncertain,
                withheld: isHidden(refs) || uncertain && unresolved() };
        })),
    };
}

export const withheldKey = (record, index) => `${record.scenarioId}:${index}`;

export function withholdCopies(selected, withheld) {
    if (!withheld?.size) return selected;
    return selected.map(record => (record.followUpPrompts ?? []).some((_, index) => withheld.has(withheldKey(record, index)))
        ? { ...record, followUpPrompts: record.followUpPrompts.map((message, index) => withheld.has(withheldKey(record, index))
            ? { status: "unavailable", text: null, reportLeftOut: true } : message) } : record);
}
