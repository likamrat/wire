import { reportContextRef } from "./report-ref.mjs";
import { matchMessage } from "./report-visibility.mjs";

// What a person left out or reworded belongs to the recorded message or call, never to its place in a list.
// A copy's key names its chat, then that message or call, in digits, so older readers of saved files still accept it.
const digits = (key, value) => BigInt("0x" + reportContextRef(key, "copy", JSON.stringify(value)).slice(5)).toString().padStart(20, "0");
const chat = record => typeof record.sourceSessionId === "string" && record.sourceSessionId ? record.sourceSessionId : null;
const scenarioRef = (key, record) => reportContextRef(key, "scenario", record.scenarioId);
// Records that name no chat share one, so an unmatched choice made in one of them can still hold text back.
const chatDigits = (key, record) => digits(key, chat(record));
const eventId = message => typeof message?.sourceEventId === "string" && message.sourceEventId ? message.sourceEventId : null;
const callIds = call => [call?.toolCallId, call?.startEventId].filter(Boolean);

// "1" names a recorded message or call by its ID. "2" means the record has no usable ID, so the key covers what
// surrounds it: any change there leaves the earlier choice unmatched.
function numbered(key, record, items, identity, unidentified) {
    const seen = new Map(), session = chat(record);
    return items.map((item, index) => {
        const id = session && identity(item);
        const name = (id ? "1" : "2") + chatDigits(key, record)
            + digits(key, id ? [session, id] : [record.scenarioId, unidentified(item, index)]);
        const repeat = seen.get(name) ?? 0;
        seen.set(name, repeat + 1);
        return repeat ? name + repeat : name;
    });
}
const plainMessage = message => [message.sourceEventId ?? null, message.sourceTimestamp ?? null, message.text ?? null];
export function followUpKeys(key, record) {
    const messages = record.followUpPrompts ?? [], around = messages.map(plainMessage);
    return numbered(key, record, messages, eventId, (message, index) => message?.sourceTimestamp && message.text ? plainMessage(message) : [around, index])
        .map(name => `${scenarioRef(key, record)}:followup:${name}`);
}
// A query has no ID of its own, only a place among its call's arguments, so the key covers those arguments too.
const argumentDigits = (key, call) => digits(key, call.requestArgs ?? null);
export function toolCopyKeys(key, record) {
    const calls = record.toolCalls ?? [];
    return numbered(key, record, calls, call => callIds(call)[0], (_call, index) => [calls.map(call => call.requestArgs ?? null), index])
        .map((name, index) => `${name}:${argumentDigits(key, calls[index])}`);
}

// Settles every copy's choice once, from the frozen records, going through the choices in the order they were made:
// the last one about a recorded message wins, wherever that message appears. A choice WIRE can't match any more can only
// leave text out, never bring it back or move it. `known` holds the chat's other records, so a message is still
// recognized when this report doesn't include the interaction the choice was made in.
export function resolveReportChoices(key, overrides, selected, known = selected) {
    const chats = new Set(selected.map(chat));
    const records = [...new Map([...selected, ...known.filter(record => chats.has(chat(record)))].map(record => [record.scenarioId, record])).values()];
    const messages = new Map(), calls = new Map(), chatNames = new Map(records.map(record => [record, chatDigits(key, record)]));
    for (const record of records) {
        const ref = scenarioRef(key, record), own = followUpKeys(key, record);
        for (const name of ["origin", "context-origin"]) messages.set(`${ref}:${name}`, { record, message: record.userPrompt });
        (record.followUpPrompts ?? []).forEach((message, index) => messages.set(own[index], { record, message }));
        toolCopyKeys(key, record).forEach((name, index) => { if (!calls.has(name)) calls.set(name, { record, call: record.toolCalls[index] }); });
    }
    const byEvent = new Map([...messages.values()].filter(item => chat(item.record) && eventId(item.message))
        .map(item => [digits(key, [chat(item.record), eventId(item.message)]), item]));
    // An interaction's reference follows from its chat and message, so this also finds one that is no longer kept.
    const byReference = new Map([...byEvent.values()].map(item => [reportContextRef(key, "scenario", `history-${chat(item.record)}-${eventId(item.message)}`), item]));
    const parse = copyKey => {
        const [scenario, kind, name = "", args, place] = copyKey.split(":");
        const type = kind === "tool" ? kind : ["origin", "context-origin", "followup"].includes(kind) ? "message" : "other";
        return { type, kind, place, scenario, args, exact: `${name}:${args}`, identified: name[0] === "1", chat: name.slice(1, 21), id: name.slice(21, 41) };
    };
    const choices = overrides.filter(edit => edit.omit !== undefined || edit.text !== undefined).map(edit => {
        const at = parse(edit.key);
        return { edit, at, target: at.type === "other" ? true : at.type === "tool" ? calls.get(at.exact)
            : messages.get(edit.key) ?? (at.kind === "followup" ? at.identified && byEvent.get(at.id) : byReference.get(at.scenario)) };
    });
    const hides = edit => edit.omit === true || edit.text !== undefined;
    // "id" when the record proves this is what the choice was about, "unsure" when it could be, otherwise null.
    function aboutMessage({ edit, at, target }, item) {
        if (!target) return (edit.chat ?? at.chat) && (edit.chat ?? at.chat) !== chatNames.get(item.record) ? null : "unsure";
        if (target.record.scenarioId === item.record.scenarioId && target.message === item.message) return "id";
        if (!target.message || !item.message || chat(target.record) !== chat(item.record)) return null;
        const kind = matchMessage(target.message, item.message);
        return kind && !chat(item.record) ? "unsure" : kind;
    }
    function aboutTool({ at, target }, own, item) {
        if (at.chat !== own.chat) return null;
        const shared = at.exact === own.exact || at.identified && callIds(item.call).some(id => digits(key, [chat(item.record), id]) === at.id)
            || target && callIds(target.call).some(id => callIds(item.call).includes(id));
        // The same call with other arguments: any of its text could be what the choice was about.
        if (shared) return at.args !== own.args ? "unsure" : at.place === own.place ? "id" : null;
        return target ? null : "unsure";
    }
    const settled = new Map();
    function resolve(copyKey) {
        if (settled.has(copyKey)) return settled.get(copyKey);
        const own = parse(copyKey), item = own.type === "tool" ? calls.get(own.exact) : messages.get(copyKey);
        let result = null;
        for (const choice of choices) {
            if (choice.at.type !== own.type) continue;
            const kind = choice.edit.key === copyKey ? "id" : !item ? null : own.type === "tool" ? aboutTool(choice, own, item) : aboutMessage(choice, item);
            if (kind === "id" || kind === "match") result = { ...choice.edit, key: copyKey };
            else if (kind === "unsure" && hides(choice.edit) && !result?.omit) result = { key: copyKey, omit: true, unsure: true };
        }
        settled.set(copyKey, result);
        return result;
    }
    // Kept with a choice, so one WIRE can't match later still says which chat it was made in.
    resolve.chat = copyKey => chatNames.get(messages.get(copyKey)?.record);
    // Whether the record still holds what a choice was made on.
    resolve.known = copyKey => Boolean(choices.find(choice => choice.edit.key === copyKey)?.target);
    return resolve;
}
