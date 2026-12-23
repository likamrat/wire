// Paging and repeated fetches within one request, from the structure of Work IQ calls only.
// A next-page marker is kept as present, absent or unavailable, never the link or any result content.
// Request arguments are compared in memory and never copied into a fact. Sequences are stated as order, never as a cause.
// A call saved before WIRE kept page information is "not kept"; unavailable is not absent, and missing is never zero.

// Self-contained so the standalone renderer and the browser can use it.
export function createFetchPatterns() {
    const NEXT_PAGE_VERSION = 1;
    const READING_VERSION = 1;
    const MAX_TEXT = 256000, MAX_ENTRIES = 100;
    const STATUSES = ["present", "absent", "unavailable"];
    const REASONS = ["saved-to-file", "not-structured", "partly-structured", "no-result"];
    const MARKERS = ["@odata.nextLink", "nextLink"];
    const TARGET_ARGUMENTS = ["entityUrls", "entityUrl", "path", "url", "functionUrl", "actionUrl", "parentUrl"];
    const PAGING_QUERY = new Set(["$skiptoken", "$skip", "skiptoken"]);
    const PAGING_ARGUMENTS = new Set(["$skiptoken", "$skip", "skiptoken", "skip", "pagetoken", "nextpagetoken", "continuationtoken", "cursor", "nextlink"]);

    const plain = value => value !== null && typeof value === "object" && !Array.isArray(value);
    const parsedObject = value => {
        if (plain(value)) return value;
        if (typeof value !== "string" || value.length > MAX_TEXT || !/^\s*\{/.test(value)) return null;
        try { const parsed = JSON.parse(value); return plain(parsed) ? parsed : null; } catch { return null; }
    };
    const marked = body => MARKERS.some(key => typeof body[key] === "string" && body[key].length > 0);

    function structuredOf(result) {
        if (plain(result?.structuredContent)) return result.structuredContent;
        const blocks = Array.isArray(result?.content) ? result.content.filter(block => block?.type === "text" && typeof block.text === "string") : [];
        const text = typeof result?.content === "string" ? result.content : blocks.length === 1 ? blocks[0].text : typeof result === "string" ? result : null;
        return text === null ? null : parsedObject(text);
    }

    // Reads one completion's result for whether it pointed to another page. Only key existence is checked.
    function recordedNextPage(data) {
        const unavailable = reason => ({ version: NEXT_PAGE_VERSION, status: "unavailable", reason });
        if (data?.success !== true) return unavailable("no-result");
        const savedToFile = data.toolTelemetry?.properties?.largeOutputWrittenToFile === "true";
        const structured = structuredOf(data.result);
        const bodies = [];
        let unreadable = 0, entries = null;
        const members = structured?.results ?? structured?.responses;
        if (Array.isArray(members)) {
            entries = 0;
            for (const entry of members.slice(0, MAX_ENTRIES)) {
                const status = entry?.statusCode ?? entry?.status;
                if (entry?.error != null || Number.isInteger(status) && (status < 200 || status > 299)) continue;
                entries++;
                const body = parsedObject(entry?.body);
                if (body) bodies.push(body); else unreadable++;
            }
            if (members.length > MAX_ENTRIES) unreadable++;
        } else if (structured) {
            const body = parsedObject(structured.body) ?? parsedObject(structured.data)
                ?? (Array.isArray(structured.value) || MARKERS.some(key => Object.hasOwn(structured, key)) ? structured : null);
            if (body) bodies.push(body); else unreadable++;
        }
        if (bodies.some(marked)) return { version: NEXT_PAGE_VERSION, status: "present" };
        if (bodies.length && !unreadable) return { version: NEXT_PAGE_VERSION, status: "absent" };
        if (entries === 0 && !unreadable) return unavailable("no-result");
        return unavailable(savedToFile && !bodies.length ? "saved-to-file" : bodies.length ? "partly-structured" : "not-structured");
    }

    function keptNextPage(value) {
        if (!plain(value) || value.version !== NEXT_PAGE_VERSION || !STATUSES.includes(value.status)) return null;
        if (value.status !== "unavailable") return { version: NEXT_PAGE_VERSION, status: value.status };
        return { version: NEXT_PAGE_VERSION, status: "unavailable", reason: REASONS.includes(value.reason) ? value.reason : "not-structured" };
    }

    // Kept page information for a call; an older WIRE kept only a present marker on returned entries.
    function nextPageOf(call) {
        const kept = keptNextPage(call?.nextPage);
        if (kept) return { status: kept.status, ...(kept.reason ? { reason: kept.reason } : {}) };
        if (Array.isArray(call?.apiResults) && call.apiResults.some(result => result?.paginationPresent === true)) return { status: "present" };
        return { status: "not-kept" };
    }

    const canonical = value => Array.isArray(value) ? value.map(canonical)
        : plain(value) ? Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])])) : value;

    function target(value) {
        let text = typeof value === "string" ? value : plain(value) && typeof value.path === "string" ? value.path : null;
        if (text === null) return null;
        const query = plain(value) && Array.isArray(value.query)
            ? value.query.filter(item => plain(item) && typeof item.key === "string").map(item => [item.key, String(item.value ?? "")]) : [];
        if (/^https?:\/\//i.test(text)) {
            try { const url = new URL(text); text = url.pathname + url.search; } catch { return { path: text, query }; }
        }
        const at = text.indexOf("?");
        if (at >= 0) for (const pair of new URLSearchParams(text.slice(at + 1))) query.push(pair);
        return { path: (at < 0 ? text : text.slice(0, at)).replace(/^\/(?:v1\.0|beta)(?=\/|$)/i, "") || "/", query };
    }

    // In-memory identity of what a call asked for, split into what it fetched and which page.
    function requestShape(call) {
        const args = plain(call?.requestArgs) ? call.requestArgs : {};
        const targets = [], rest = {}, paging = [];
        for (const [key, value] of Object.entries(args)) {
            if (TARGET_ARGUMENTS.includes(key)) {
                const found = [].concat(value).map(target);
                if (found.every(Boolean) && found.length) { targets.push(...found); continue; }
            }
            if (PAGING_ARGUMENTS.has(key.toLowerCase())) paging.push(["argument", key, canonical(value)]);
            else rest[key] = canonical(value);
        }
        const fetched = targets.map(({ path, query }) => {
            const kept = [];
            for (const [key, value] of query) {
                if (PAGING_QUERY.has(key.toLowerCase())) paging.push(["query", path, key, value]);
                else kept.push(JSON.stringify([key, value]));
            }
            return JSON.stringify([path, kept.sort()]);
        }).sort();
        const paths = [...new Set(targets.map(item => item.path))].sort();
        const request = JSON.stringify([call?.tool ?? null, fetched, rest]);
        const page = paging.length ? JSON.stringify(paging.map(item => JSON.stringify(item)).sort()) : null;
        return { tool: call?.tool ?? null, paths, operation: paths.length ? null : request, request, page, exact: JSON.stringify([request, page]) };
    }

    const time = value => typeof value === "string" && Number.isFinite(Date.parse(value)) ? Date.parse(value) : null;
    const sameOperation = (earlier, later) => earlier.shape.tool === later.shape.tool && (later.shape.paths.length
        ? later.shape.paths.every(path => earlier.shape.paths.includes(path)) : earlier.shape.operation === later.shape.operation);
    const savedToFile = call => plain(call?.copilotFacts) && call.copilotFacts.version === 1 && plain(call.copilotFacts.savedToFile);

    const words = Object.freeze({
        nextPage: {
            present: "The result pointed to another page",
            absent: "The result had no next page",
            "saved-to-file": "Next page unknown: the result went to a file, so WIRE couldn't read its page information",
            "not-structured": "Next page unknown: the result has no page information WIRE can read",
            "partly-structured": "Next page unknown: WIRE could read page information for only part of the result",
            "not-kept": "Not kept: WIRE saved this call before it kept page information",
        },
        repeat: {
            "next-page": "Next page: the earlier result pointed to another page and this call asked for one",
            "same-request": "Fetched again: the same request as an earlier call in this request, not a next page",
            "changed-request": "Fetched again: the same operation as an earlier call, with different details, not a next page",
            "same-page": "Fetched again: the same page an earlier call already fetched",
            "marker-unavailable": "Can't tell whether this is the next page: the earlier call's page information wasn't available",
            "no-next-page-marker": "Asked for another page, but the earlier call's result had no next page",
            "completion-unknown": "Can't tell whether this is the next page: the earlier call's completion time was not recorded",
            overlapping: "Asked for another page before the earlier call had finished",
        },
        afterLargeResult: "Came after an earlier call to the same operation whose result was too large and went to a file",
        afterHistoryTrim: kind => `Copilot trimmed the chat history (${kind}) between the earlier call and this one`,
        // A trim near the linked pair that can't be placed between them: said as such, never counted as between or as none.
        trimTiming: {
            "completion-unknown": kind => `Copilot trimmed the chat history (${kind}) after the earlier call started. That call's completion time wasn't recorded, so WIRE can't tell whether the trim came between the two calls`,
            "during-earlier-call": kind => `Copilot trimmed the chat history (${kind}) while the earlier call was still running, so the trim isn't counted as between the two calls`,
        },
        sequenceOnly: "WIRE shows the order these happened in, not the reason.",
    });

    // Every Work IQ call in one request, read together. `historyTrims` is the run-facts reader for the record
    // (null: trims not kept); only main-chat trims count. Returns a reading per toolCallId.
    function interactionReadings(record, { historyTrims } = {}) {
        const calls = (Array.isArray(record?.toolCalls) ? record.toolCalls : []).filter(call => typeof call?.toolCallId === "string")
            .map((call, index) => ({ call, index, start: time(call.startedAt), end: time(call.completedAt), shape: requestShape(call) }))
            .sort((a, b) => (a.start ?? Infinity) - (b.start ?? Infinity) || (a.call.order ?? 0) - (b.call.order ?? 0) || a.index - b.index);
        const trims = typeof historyTrims === "function" ? historyTrims(record) : null;
        const kept = plain(trims) && trims.version === 1 && Array.isArray(trims.events);
        const mainTrims = kept ? trims.events.filter(event => event?.scope === "main" && ["compaction", "truncation"].includes(event.kind) && time(event.at) !== null) : [];
        const readings = new Map();
        calls.forEach((item, position) => {
            const nextPage = nextPageOf(item.call);
            const earlier = item.start === null ? [] : calls.slice(0, position).filter(other => other.start !== null && sameOperation(other, item));
            let repeat = null;
            if (earlier.length) {
                const exact = earlier.findLast(other => other.shape.exact === item.shape.exact);
                const previous = exact ?? earlier.at(-1);
                let kind, basis;
                if (!item.shape.page) [kind, basis] = ["fetched-again", exact ? "same-request" : "changed-request"];
                else if (exact) [kind, basis] = ["fetched-again", "same-page"];
                else {
                    const marker = nextPageOf(previous.call).status;
                    if (marker === "present" && previous.end === null) [kind, basis] = ["unclear", "completion-unknown"];
                    else if (marker === "present" && previous.end <= item.start) [kind, basis] = ["next-page", "next-page"];
                    else if (marker === "present") [kind, basis] = ["unclear", "overlapping"];
                    else if (marker === "absent") [kind, basis] = ["unclear", "no-next-page-marker"];
                    else [kind, basis] = ["unclear", "marker-unavailable"];
                }
                // A file has its own call ID. A trim described as "between" refers to the linked pair.
                const large = kind === "next-page" ? null : earlier.findLast(other => other.end !== null && other.end <= item.start && savedToFile(other.call));
                const trim = kind === "next-page" || previous.end === null ? null
                    : mainTrims.findLast(event => time(event.at) >= previous.end && time(event.at) <= item.start);
                // A trim after the earlier call started that can't be placed between the pair: its completion is unknown, or the
                // trim came before that call finished. A trim before the earlier call started belongs to neither.
                const near = kind === "next-page" || trim ? null : mainTrims.findLast(event => time(event.at) >= previous.start && time(event.at) <= item.start
                    && (previous.end === null || time(event.at) < previous.end));
                repeat = { of: previous.call.toolCallId, kind, basis,
                    ...(basis === "marker-unavailable" ? { earlierPage: nextPageOf(previous.call) } : {}),
                    afterLargeResult: large ? large.call.toolCallId : null,
                    afterHistoryTrim: trim ? { at: trim.at, kind: trim.kind } : null,
                    historyTrimTiming: near ? { at: near.at, kind: near.kind, reason: previous.end === null ? "completion-unknown" : "during-earlier-call" } : null,
                    historyTrims: kind === "next-page" ? null : !kept ? "not-kept" : trims.complete === true ? "complete" : "partial" };
            }
            const timing = repeat?.historyTrimTiming;
            const plainWords = {
                nextPage: nextPage.status === "unavailable" ? (nextPage.reason === "no-result" ? null : words.nextPage[nextPage.reason]) : words.nextPage[nextPage.status],
                repeat: repeat ? words.repeat[repeat.basis] : null,
                sequence: repeat && (repeat.afterLargeResult || repeat.afterHistoryTrim || timing) ? [repeat.afterLargeResult && `${words.afterLargeResult}.`,
                    repeat.afterHistoryTrim && `${words.afterHistoryTrim(repeat.afterHistoryTrim.kind)}.`,
                    timing && `${words.trimTiming[timing.reason](timing.kind)}.`, words.sequenceOnly].filter(Boolean).join(" ") : null,
            };
            readings.set(item.call.toolCallId, { version: READING_VERSION, nextPage, repeat, plain: plainWords });
        });
        return readings;
    }

    // A period's reading from Analyze's tool rows, each carrying `fetchPattern` (its call's reading).
    // Shares are percentage first with the count in parentheses, and each names what it's out of.
    function summarizeFetchPatterns(rows) {
        const share = (n, of) => ({ count: n, of, text: of ? `${(Math.round(n / of * 1000) / 10).toFixed(1).replace(/\.0$/, "")}% (${n.toLocaleString("en-US")})` : null });
        const calls = rows.filter(row => row?.toolCallId && row.fetchPattern?.version === READING_VERSION);
        const status = key => calls.filter(row => row.fetchPattern.nextPage.status === key);
        const known = calls.filter(row => row.fetchPattern.nextPage.status !== "not-kept");
        const unavailable = status("unavailable").filter(row => row.fetchPattern.nextPage.reason !== "no-result");
        const repeats = calls.filter(row => row.fetchPattern.repeat);
        const kind = key => repeats.filter(row => row.fetchPattern.repeat.kind === key);
        const fetchedAgain = kind("fetched-again"), unclear = kind("unclear"), notPaging = [...fetchedAgain, ...unclear];
        const changed = fetchedAgain.filter(row => row.fetchPattern.repeat.basis === "changed-request").length;
        const interactions = list => new Set(list.map(row => row.scenarioId)).size;
        const afterLarge = notPaging.filter(row => row.fetchPattern.repeat.afterLargeResult);
        const afterTrim = notPaging.filter(row => row.fetchPattern.repeat.afterHistoryTrim);
        const trimUnplaced = notPaging.filter(row => row.fetchPattern.repeat.historyTrimTiming);
        const trimsRead = notPaging.filter(row => row.fetchPattern.repeat.historyTrims !== "not-kept");
        return {
            version: 1, calls: calls.length,
            nextPage: { kept: share(known.length, calls.length), notKept: share(calls.length - known.length, calls.length),
                present: share(status("present").length, known.length), absent: share(status("absent").length, known.length),
                unavailable: share(unavailable.length, known.length),
                noResult: share(status("unavailable").filter(row => row.fetchPattern.nextPage.reason === "no-result").length, known.length),
                savedToFile: share(unavailable.filter(row => row.fetchPattern.nextPage.reason === "saved-to-file").length, known.length) },
            repeats: { calls: share(repeats.length, calls.length), interactions: interactions(repeats),
                nextPage: share(kind("next-page").length, repeats.length), fetchedAgain: share(fetchedAgain.length, repeats.length),
                // Fetched again, by what was asked for: the same request or page, or the same operation with different details.
                matchingDetails: share(fetchedAgain.length - changed, repeats.length), differentDetails: share(changed, repeats.length),
                unclear: share(unclear.length, repeats.length),
                unclearMarkerUnavailable: share(unclear.filter(row => row.fetchPattern.repeat.basis === "marker-unavailable").length, repeats.length) },
            afterLargeResult: { calls: share(afterLarge.length, notPaging.length), interactions: interactions(afterLarge),
                fetchedAgain: afterLarge.filter(row => row.fetchPattern.repeat.kind === "fetched-again").length,
                unclear: afterLarge.filter(row => row.fetchPattern.repeat.kind === "unclear").length },
            afterHistoryTrim: { calls: share(afterTrim.length, notPaging.length), interactions: interactions(afterTrim),
                trimsKept: share(trimsRead.length, notPaging.length),
                trimsPartial: share(trimsRead.filter(row => row.fetchPattern.repeat.historyTrims === "partial").length, notPaging.length),
                timingUnknown: share(trimUnplaced.filter(row => row.fetchPattern.repeat.historyTrimTiming.reason === "completion-unknown").length, notPaging.length),
                duringEarlierCall: share(trimUnplaced.filter(row => row.fetchPattern.repeat.historyTrimTiming.reason === "during-earlier-call").length, notPaging.length) },
            meaning: "A repeat asks for the same operation as an earlier call in its request. Paging indicated means a new page request followed a completed call whose result pointed to another page. WIRE compares requests, not results. " + words.sequenceOnly,
        };
    }

    return { NEXT_PAGE_VERSION, READING_VERSION, recordedNextPage, keptNextPage, nextPageOf, interaction: interactionReadings,
        summarize: summarizeFetchPatterns, words };
}

const patterns = createFetchPatterns();
export const { NEXT_PAGE_VERSION, recordedNextPage, keptNextPage, nextPageOf } = patterns;
export const fetchPatternReadings = patterns.interaction, summarizeFetchPatterns = patterns.summarize, fetchPatternWords = patterns.words;
