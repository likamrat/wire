// Selection only. Inputs must already be authorized; this never looks up source text.
export function createRequestContext() {
    const eventId = prompt => typeof prompt?.sourceEventId === "string" && prompt.sourceEventId ? prompt.sourceEventId : null;
    const instant = value => typeof value === "string" && Number.isFinite(Date.parse(value)) ? Date.parse(value) : null;
    const disputed = prompt => prompt?.capture?.conflict || prompt?.capture?.reason === "ambiguous-link"
        || prompt?.requestRelation === "conflicting";
    function sameMessage(copy, origin) {
        return eventId(copy) !== null && eventId(copy) === eventId(origin)
            && instant(copy.sourceTimestamp) !== null && copy.sourceTimestamp === origin.sourceTimestamp
            && copy.status === "full" && origin.status === "full" && typeof copy.text === "string" && copy.text === origin.text
            && !disputed(copy) && !disputed(origin);
    }
    function compare(left, right) {
        const a = instant(left.at), b = instant(right.at);
        return a !== null && b !== null ? a - b : a !== null ? -1 : b !== null ? 1 : 0;
    }
    function select(records, anchorId, reader) {
        const anchor = records.find(record => record.scenarioId === anchorId);
        if (!anchor) return { anchorId, groups: [], messages: [], gaps: ["The selected interaction is no longer retained."] };
        const gaps = [], neighbors = records.filter(record => record !== anchor && record.scenarioId !== anchorId
            && anchor.sourceSessionId && record.sourceSessionId === anchor.sourceSessionId);
        // A reader may show another visible copy's recorded sender. Never change the
        // saved prompt or use that copy to decide whether this was a follow-up.
        const copies = new Map(), hiddenEvents = new Set();
        const laterIds = new Set();
        if (reader) for (const prompt of anchor.followUpPrompts ?? []) {
            const id = eventId(prompt);
            if (!id) continue;
            if (laterIds.has(id)) copies.set(id, null);
            laterIds.add(id);
        }
        const sameSource = record => record.sourceHost === anchor.sourceHost && record.chatOrigin === anchor.chatOrigin
            && record.chatOrigin !== null && (record.sourceOrigin ?? "app") === (anchor.sourceOrigin ?? "app");
        if (laterIds.size) for (const record of neighbors) {
            if (!sameSource(record)) continue;
            const hidden = reader.hidden.has(record.scenarioId);
            for (const prompt of [record.userPrompt, ...record.followUpPrompts ?? []]) {
                const id = eventId(prompt);
                if (!laterIds.has(id)) continue;
                if (hidden) hiddenEvents.add(id);
                else copies.set(id, copies.has(id) ? null : prompt);
            }
        }
        function withSender(prompt, other) {
            if (!reader || !other || prompt.authorship !== undefined || prompt.provenance !== "recorded-user-message-origin-unverified"
                || !sameMessage(prompt, other) || !other.authorship) return prompt;
            const author = reader.authorship.read(other);
            return author.actor === "unknown" ? prompt : { ...prompt, authorship: author };
        }
        if (!anchor.sourceSessionId) gaps.push("Chat identity was not retained; surrounding groups cannot be linked.");
        else if (!eventId(anchor.userPrompt)) gaps.push("The selected message identity was not retained; preceding groups cannot be linked.");
        const follows = (before, after) => {
            const id = eventId(after.userPrompt);
            return id && before.followUpPrompts?.some(prompt => eventId(prompt) === id);
        };
        const chronologicallyLinked = (before, after) => {
            const a = instant(before.userPrompt?.sourceTimestamp), b = instant(after.userPrompt?.sourceTimestamp);
            return a !== null && b !== null && a <= b && eventId(before.userPrompt) !== eventId(after.userPrompt)
                && before.followUpPrompts.some(prompt => eventId(prompt) === eventId(after.userPrompt)
                    && instant(prompt.sourceTimestamp) === b);
        };
        const adjacent = direction => {
            const candidates = neighbors.filter(record => direction === "before" ? follows(record, anchor) : follows(anchor, record));
            if (candidates.length > 1) {
                gaps.push(`Multiple retained groups share the ${direction === "before" ? "preceding" : "following"} message link; none was added as adjacent context.`);
                return null;
            }
            const record = candidates[0];
            if (!record) return null;
            if (reader && (!sameSource(record) || reader.hidden.has(record.scenarioId))) return null;
            if (!(direction === "before" ? chronologicallyLinked(record, anchor) : chronologicallyLinked(anchor, record))) {
                gaps.push("A stored message link has missing or conflicting chronology; that neighboring group was not added.");
                return null;
            }
            if (!reader) return record;
            const [before, after] = direction === "before" ? [record, anchor] : [anchor, record];
            const origin = after.userPrompt, matches = before.followUpPrompts.filter(p => eventId(p) === eventId(origin));
            const [copy] = matches;
            if (matches.length !== 1 || !sameMessage(copy, origin)) {
                gaps.push("The saved message copies disagree. The neighboring interaction isn't shown.");
                return null;
            }
            if (direction === "before") return record;
            if (hiddenEvents.has(eventId(origin))) return null;
            if (copies.get(eventId(origin)) !== origin) {
                gaps.push("More than one saved copy could match this message. The neighboring interaction isn't shown.");
                return null;
            }
            const supplied = reader.authorship.read(copy), recorded = reader.authorship.read(origin);
            if (supplied.actor !== "unknown" && recorded.actor !== "unknown" && supplied.actor !== recorded.actor) {
                gaps.push("The saved sender details disagree. The later message shows the sender recorded with this interaction.");
                return null;
            }
            return { ...record, userPrompt: withSender(copy, origin) };
        };
        const previous = adjacent("before"), next = adjacent("after");
        const groups = [
            ...(previous ? [{ scenario: previous, relation: "preceding" }] : []),
            { scenario: anchor, relation: "selected" },
            ...(next && next !== previous ? [{ scenario: next, relation: "following" }] : []),
        ];
        const originIds = new Set(groups.map(group => eventId(group.scenario.userPrompt)).filter(Boolean));
        const messages = [];
        for (const { scenario, relation } of groups) {
            messages.push({ key: `prompt:${scenario.scenarioId}`, scenarioId: scenario.scenarioId, kind: "prompt",
                at: scenario.userPrompt?.sourceTimestamp, source: scenario.userPrompt, relation });
            if (relation !== "selected") continue;
            for (const [index, prompt] of (scenario.followUpPrompts ?? []).entries()) {
                // The same retained event is shown once, as its own group's prompt.
                if (eventId(prompt) && (originIds.has(eventId(prompt)) || hiddenEvents.has(eventId(prompt)))) continue;
                messages.push({ key: `followup:${scenario.scenarioId}:${eventId(prompt) ?? index}`, scenarioId: scenario.scenarioId,
                    kind: "follow-up", at: prompt.sourceTimestamp, source: withSender(prompt, copies.get(eventId(prompt))), relation: "inferred-follow-up" });
            }
        }
        return {
            anchorId, groups, messages: messages.sort(compare), gaps,
            boundary: "Selected interaction and at most one linked group on either side. Links use the same recorded message ID within this chat, not inferred task boundaries.",
            limitation: "Available retained context only, not a complete conversation. The normal source keeps at most the nearest following message per group; other messages or replies may be missing.",
        };
    }
    function actionOrdinals(scenario) {
        const items = [];
        function add(sources, identity) {
            const seen = new Map();
            for (const source of sources ?? []) {
                const id = identity(source);
                if (id && seen.has(id)) { seen.get(id).push(source); continue; }
                const members = [source];
                items.push({ at: source.startedAt, members });
                if (id) seen.set(id, members);
            }
        }
        add(scenario.toolCalls, call => call.toolCallId ? `call:${call.toolCallId}` : call.startEventId && `start:${call.startEventId}`);
        add(scenario.graphActivities, site => site.activityId);
        add(scenario.httpRecords, record => record.recordId);
        return new Map(items.sort(compare).flatMap(({ members }, index) => members.map(source => [source, index + 1])));
    }
    return { select, compare, actionOrdinals, sameMessage };
}
