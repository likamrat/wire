import { reportContextRef } from "./report-ref.mjs";
import { matchMessage, trustedId } from "./report-visibility.mjs";

// What a person left out or reworded belongs to the recorded message or call, never to its place in a list.
// A copy's key names that message in digits, so older readers of saved files still accept it.
const digits = (key, value) => BigInt("0x" + reportContextRef(key, "copy", JSON.stringify(value)).slice(5)).toString().padStart(20, "0");
const chat = record => typeof record.sourceSessionId === "string" && record.sourceSessionId ? record.sourceSessionId : null;
const callId = call => call?.toolCallId || call?.startEventId || null;
const scenarioRef = (key, record) => reportContextRef(key, "scenario", record.scenarioId);
const suffix = key => key.slice(key.indexOf(":") + 1);

// "1" names a recorded message or call. "2" means the record has no usable identity: its key also covers what surrounds
// it, so any change there leaves the earlier choice unmatched, and the messages it could mean are withheld.
function numbered(key, record, items, identity, unidentified) {
    const seen = new Map(), session = chat(record);
    return items.map((item, index) => {
        const id = session && identity(item);
        const value = id ? ["1", digits(key, [session, id])] : ["2", digits(key, session ?? record.scenarioId), digits(key, [record.scenarioId, unidentified(item, index)])];
        const name = value.join(""), repeat = seen.get(name) ?? 0;
        seen.set(name, repeat + 1);
        return repeat ? name + repeat : name;
    });
}
const plainMessage = message => [message.sourceEventId ?? null, message.sourceTimestamp ?? null, message.text ?? null];
export function followUpKeys(key, record) {
    const messages = record.followUpPrompts ?? [], around = messages.map(plainMessage);
    return numbered(key, record, messages, message => typeof message?.sourceEventId === "string" && message.sourceEventId,
        (message, index) => message?.sourceTimestamp && message.text ? plainMessage(message) : [around, index])
        .map(name => `${scenarioRef(key, record)}:followup:${name}`);
}
export function toolCopyKeys(key, record) {
    const calls = record.toolCalls ?? [];
    return numbered(key, record, calls, callId, (_call, index) => [calls.map(call => call.requestArgs ?? null), index]);
}

// Works out every copy's choice once, from the frozen records. `known` holds the chat's other records, so a message is
// still recognized when this report doesn't include the interaction the choice was made in.
export function resolveReportChoices(key, overrides, selected, known = selected) {
    const chats = new Set(selected.map(chat));
    const records = [...new Map([...selected, ...known.filter(record => chats.has(chat(record)))].map(record => [record.scenarioId, record])).values()];
    const messages = [], calls = new Map();
    for (const record of records) {
        const ref = scenarioRef(key, record), own = followUpKeys(key, record);
        for (const name of ["origin", "context-origin"]) messages.push({ record, message: record.userPrompt, key: `${ref}:${name}` });
        (record.followUpPrompts ?? []).forEach((message, index) => messages.push({ record, message, key: own[index] }));
        toolCopyKeys(key, record).forEach((name, index) => calls.set(name, { record, call: record.toolCalls[index] }));
    }
    const byCopy = new Map(messages.map(item => [item.key, item]));
    const byMessage = new Map(messages.filter(item => /:followup:1/.test(item.key)).map(item => [suffix(item.key), item]));
    const chosen = overrides.filter(edit => edit.omit === true || edit.text !== undefined);
    const byKey = new Map(overrides.map(edit => [edit.key, edit]));
    // The recorded message a choice names, or null when nothing recorded matches it any more.
    const named = chosen.filter(edit => /:(?:origin|context-origin|followup:\d+)$/.test(edit.key)).map(edit => {
        const target = byCopy.get(edit.key) ?? byMessage.get(suffix(edit.key));
        // An interaction's reference follows from its chat and message, so this also finds one that is no longer kept.
        const gone = target || !/origin$/.test(edit.key) ? null : messages.find(item => chat(item.record) && item.message?.sourceEventId
            && edit.key.startsWith(reportContextRef(key, "scenario", `history-${chat(item.record)}-${item.message.sourceEventId}`) + ":"));
        return { edit, target: target ?? gone };
    });
    function sameMessage(target, item) {
        if (target.record.scenarioId === item.record.scenarioId && target.message === item.message) return "id";
        if (!target.message || !item.message || chat(target.record) !== chat(item.record)) return null;
        const kind = matchMessage(target.message, item.message);
        return kind && !chat(item.record) ? "unsure" : kind;
    }
    function forMessage(copyKey) {
        const item = byCopy.get(copyKey), own = byKey.get(copyKey);
        // A choice made on this exact copy is settled, including putting it back.
        if (!item || own?.omit !== undefined) return own ?? null;
        let omit = false, unsure = false, text = own?.text;
        for (const { edit, target } of named) {
            const kind = target ? sameMessage(target, item)
                : /:followup:2/.test(edit.key) && !trustedId(item.message)
                    && suffix(edit.key).startsWith("followup:2" + digits(key, chat(item.record) ?? item.record.scenarioId)) ? "unsure" : null;
            if (kind === "id" || kind === "match") {
                if (edit.omit === true) omit = true; else text ??= edit.text;
            } else if (kind === "unsure" && (edit.omit === true || !target)) unsure = true;
        }
        if (omit) return { key: copyKey, omit };
        if (unsure && own?.text === undefined) return { key: copyKey, omit: true, unsure };
        return text === undefined ? null : { key: copyKey, text };
    }
    function forTool(copyKey) {
        const [, , name, place] = copyKey.split(":"), item = calls.get(name), own = byKey.get(copyKey);
        if (own) return own;
        const same = edit => {
            const [, kind, other, at] = edit.key.split(":");
            if (kind !== "tool" || at !== place) return null;
            if (other === name) return "id";
            const target = calls.get(other);
            if (target && item) return chat(target.record) && chat(target.record) === chat(item.record)
                && ["toolCallId", "startEventId"].some(field => target.call[field] && target.call[field] === item.call[field]) ? "id" : null;
            return !target && other.startsWith("2") && name.startsWith("2") && other.slice(1, 21) === name.slice(1, 21) ? "unsure" : null;
        };
        const match = chosen.map(edit => ({ edit, kind: same(edit) })).filter(value => value.kind);
        const exact = match.find(value => value.kind === "id");
        if (exact) return { ...exact.edit, key: copyKey };
        return match.length ? { key: copyKey, omit: true, unsure: true } : null;
    }
    const isTool = copyKey => /^scenario-[a-f0-9]+:tool:/.test(copyKey);
    const resolve = copyKey => isTool(copyKey) ? forTool(copyKey) : forMessage(copyKey);
    // Whether the record still holds what a choice was made on.
    resolve.known = copyKey => isTool(copyKey) ? calls.has(copyKey.split(":")[2])
        : !/:(?:origin|context-origin|followup:\d+)$/.test(copyKey) || Boolean(byCopy.get(copyKey) ?? byMessage.get(suffix(copyKey)));
    return resolve;
}
