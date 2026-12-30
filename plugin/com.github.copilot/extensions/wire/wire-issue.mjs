// One request as an issue for the Work IQ product team. WIRE builds one list of what happened and takes out what the person left out;
// the title, the text and the JSON are all written from that list. The prompt, chat name, session and local link never enter it.
import { inQuotes, keptWords } from "./wire-entry-errors.mjs";
import { missingText, timeZoneName } from "./wire-guidance.mjs";
import { FIELDS, TOPICS } from "./wire-issue-choices.mjs";

const OUTCOME = {
    success: "completed", failure: "failed", partial: "partly completed",
    transport: "got no response because the connection failed", unknown: "ended with no recorded outcome", unended: "has no recorded end",
};
// WIRE's fixed names for a kind of failure (failureKindTitles in web/recorded-results.mjs, which the plugin can't load), never a title
// made from an error's own words.
const CATEGORY = {
    delivery: "Not delivered to Work IQ", "sign-in": "Sign-in needed", access: "Access refused", timeout: "Timed out",
    unavailable: "Service unreachable", "too-large": "Too large to return", throttled: "Throttled", "not-found": "Not found",
    invalid: "Rejected as invalid", service: "Service error",
};
// How a call relates to an earlier one, by WIRE's own reading of it (fetchPattern's basis): its words in the JSON, then in the text. The
// basis itself decides everything else, never these words.
const RELATION = {
    "same-request": ["same recorded details", n => `Same recorded request details as ${n}`],
    "same-page": ["same page", n => `Asked for the same page as ${n}`],
    "changed-request": ["same operation, different details", n => `Same operation as ${n}, with different recorded details`],
    "next-page": ["next page", n => `${n}'s result indicated another page; this call requested one`],
    "no-next-page-marker": ["another page, with no marker for it", n => `Requested another page, but ${n}'s result had no next-page marker`],
    overlapping: ["another page, before the earlier call ended", n => `Requested another page before ${n} had ended`],
    unsure: ["can't tell whether next page", (n, because) => `WIRE can't tell whether this is the next page after ${n}: ${because}`],
    unplaced: ["another page, can't tell after which call", () => "Requested another page. WIRE can't tell which call it follows"],
    unsaved: ["can't tell whether a repeat", (n, because) => `WIRE can't tell whether this repeats ${n}: ${because}`],
};
const SAME = new Set(["same-request", "same-page"]), PAGING = new Set(["next-page", "no-next-page-marker", "overlapping", "unsure", "unplaced"]);
const UNLISTED = "an unlisted earlier call";
// Why WIRE can't tell, by its own reason for not having the earlier call's page information.
const UNSURE = {
    "saved-to-file": "its result went to a file", "not-structured": "its page information couldn't be read",
    "partly-structured": "only part of its page information could be read", "not-kept": "its page information wasn't kept",
    "no-result": "it has no result to check", "completion-unknown": "its end time wasn't recorded",
};
const PAGE = { present: "indicated", absent: "no marker" };

const known = value => value?.version === 1 ? value : null;
const real = code => code != null && code !== "" && code !== "failure" ? String(code) : null;
const count = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
const listed = items => items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
const tidy = value => Object.fromEntries(Object.entries(value).filter(([, item]) => item != null && item.length !== 0));
const labelOf = call => [call.tool, call.operation].filter(Boolean).join(" ");
const capital = text => `${text[0].toUpperCase()}${text.slice(1)}`;
const its = phrase => phrase.replace("the error text", "its text");
// Call numbers, three or more in a row as a range.
function callsNamed(calls) {
    const runs = [];
    for (const { n } of calls) {
        if (runs.at(-1)?.at(-1) === n - 1) runs.at(-1).push(n);
        else runs.push([n]);
    }
    const names = runs.flatMap(run => run.length > 2 ? [`${run[0]} to ${run.at(-1)}`] : run);
    return `${calls.length === 1 ? "call" : "calls"} ${listed(names)}`;
}
// One value for every call, or each value with its calls.
function perCall(calls, valueOf) {
    const groups = Map.groupBy(calls, valueOf);
    if (groups.size === 1) return groups.keys().next().value;
    return [...groups].map(([value, own]) => `${value} for ${callsNamed(own)}`).join("; ");
}

// Every error the call, its result and its returned entries kept, each under its own owner.
function errorsOf({ source, outcome, failure }) {
    const words = keptWords(source), result = known(source?.resultEvidence);
    const errors = words.filter(word => !word.entry).map(word => ({ ...word, owner: word.owner.replace("-", " ") }));
    const returned = entryErrors(source, words);
    // A code kept beside the call's error can be one only its entries recorded; then it stays theirs.
    const code = real(known(source?.failureEvidence)?.code), beside = code && ![...errors, ...returned].some(error => error.code === code);
    let own = errors.find(error => error.owner === "call");
    if (!own && (beside || outcome === "failure")) errors.unshift(own = { owner: "call" });
    // The one status WIRE reads out of an error's words (mcpTransportHttpError, which the plugin can't load).
    if (known(source?.failureEvidence)?.diagnostic?.source === "completion-error" && /^MCP request failed: Transport send error: Client error: HTTP 4\d\d\b/.test(own?.text)) own.statusInWords = true;
    if (beside) own.code = [own.code, code].filter(Boolean).join(" and ");
    if (outcome === "failure" && !own.text && !own.gap) own.missing = whyNoText(failure?.messageStatus);
    if (result?.statusCode >= 400 && !errors.some(error => error.status === result.statusCode)) errors.push({ owner: "result", status: result.statusCode });
    if (result?.applicationError && !errors.length && !returned.length) errors.push({ owner: "result", missing: "reported, with no details WIRE can show" });
    return [...errors, ...returned];
}
// "Not recorded" only when the source supplied none; otherwise why WIRE has none.
function whyNoText(status) {
    if (status === "not-supplied") return "no message recorded";
    const kept = missingText(status);
    return kept === "no message recorded" ? "WIRE has no message of its own to show" : its(kept);
}
// An entry's own number, or its place among the saved ones when their numbers can't be told apart.
function entryNames(entries) {
    const numbers = entries.map(entry => entry?.index), placed = numbers.every(Number.isSafeInteger) && new Set(numbers).size === numbers.length;
    return numbers.map((number, at) => placed ? `returned entry ${number + 1}` : `saved entry ${at + 1}`);
}
function entryErrors(source, words) {
    const entries = source?.apiResults ?? [], names = entryNames(entries);
    return entries.flatMap((entry, at) => {
        const own = words.filter(word => word.entry === at + 1), main = own.find(word => word.owner === "entry") ?? {};
        const status = Number.isInteger(entry?.statusCode) ? entry.statusCode : null, code = real(entry?.errorCode);
        if (!own.length && !code && !(status >= 400)) return [];
        // Where the entry and its error disagree, both are kept.
        const says = [
            status && main.status && main.status !== status && `HTTP ${main.status}`,
            code && main.code && main.code !== code && `code ${main.code}`,
        ].filter(Boolean).join(", ");
        const details = own.filter(word => word.owner !== "entry").map(word => ({ ...word, owner: `${names[at]} detail` }));
        return [{ ...main, owner: names[at], status: status ?? main.status, code: code ?? main.code, says: says || null }, ...details];
    });
}
// Whose request ID is whose, only as recorded: one kept with an error but no owner stays unclear.
function requestIdsOf({ source }) {
    const ids = known(source?.requestIds), entries = source?.apiResults ?? [], names = entryNames(entries);
    const nameOf = index => entries.filter(entry => entry?.index === index).length === 1 ? names[entries.findIndex(entry => entry?.index === index)] : "a returned entry";
    const owned = (ids?.call ?? []).map(id => ({ owner: "call", id }));
    for (const { index, requestIds } of ids?.entries ?? []) owned.push(...requestIds.map(id => ({ owner: nameOf(index), id })));
    const loose = [source?.failureEvidence, source?.resultEvidence].map(evidence => known(evidence)?.diagnostic?.requestId).filter(Boolean);
    for (const id of [...(ids?.error ?? []), ...loose]) {
        if (!owned.some(item => item.id === id)) owned.push({ owner: "unclear", id });
    }
    return owned.map(({ owner, id }) => ({ owner, id: id ?? "in a form WIRE doesn't keep" }));
}
// The operation a call asked for, as recorded, with a batch's paths in any order.
const operationOf = call => JSON.stringify([call.tool, [...call.paths].sort(), call.serviceReading?.label]);
// What a call asked for apart from the page, whatever its order, encoding or full web address. WIRE's own reader uses these names for a page too
// (web/fetch-patterns.mjs, which the plugin can't load).
const PAGE_DETAIL = /^\$?skip(token)?$|^(next)?pagetoken$|^continuationtoken$|^cursor$|^nextlink$/i;
function askedFor({ source }) {
    const items = Object.entries(source?.requestArgs ?? {}).filter(([name]) => !PAGE_DETAIL.test(name)).flatMap(([name, value]) => [value].flat().map(item => [name, item]));
    const addresses = [], asks = JSON.stringify(items.map(([name, item]) => {
        const address = typeof item === "string" ? item : item?.path;
        if (typeof address !== "string" || !/^(https?:\/)?\//i.test(address)) return JSON.stringify([name, item]);
        const [, path, query] = /^(?:https?:\/\/[^/?]+)?(?:\/(?:v1\.0|beta)(?=\/))?([^?]*)\??(.*)$/is.exec(address);
        addresses.push(path);
        const details = [...new URLSearchParams(query), ...(Array.isArray(item.query) ? item.query.map(({ key, value }) => [key, String(value ?? "")]) : [])];
        return JSON.stringify([name, path, details.filter(([key]) => !PAGE_DETAIL.test(key)).map(pair => JSON.stringify(pair)).sort()]);
    }).sort());
    return { asks, addresses };
}
// Whether a call's result may have indicated another page. Only a recorded "no marker" says it didn't, or a failure without a marker.
const mayPoint = call => pointsOn(call) || call.fetchPattern?.nextPage?.status !== "absent" && call.outcome !== "failure";
// Whether a page request could follow a call WIRE's reading doesn't link it to. A missing start or end says nothing about their order.
function mayLead(other, call) {
    if (other === call || other.tool !== call.tool || !mayPoint(other) || other.start && other.n > call.n || other.end > call.start) return false;
    if (other.addresses.length && call.addresses.length) return other.addresses.some(path => call.addresses.includes(path));
    if (other.paths.length && call.paths.length) return other.paths.some(path => !path?.startsWith("/") || call.paths.includes(path));
    return other.paths.length !== call.paths.length || other.asks === call.asks || [other.asks, call.asks].includes("[]");
}
// The earlier call a call relates to. A match read from missing details isn't a match, nor is one for another operation. `before` are the
// calls WIRE's reading links it to, one after the other.
function relationTo(call, earlier, before, calls) {
    const { basis, earlierPage } = call.fetchPattern.repeat, forPage = !SAME.has(basis) && basis !== "changed-request";
    if (!forPage && operationOf(call) !== operationOf(earlier)) return undefined;
    const saved = [call, earlier].every(item => Object.keys(item.source?.requestArgs ?? {}).length);
    if (!saved) return { kind: "unsaved", as: earlier.n, because: "request details weren't saved for both" };
    // A page is placed after a call only when every earlier one asked for the same thing and no unlinked one could lead to it. A call without the
    // marker, or still running, isn't the one it follows while another one's marker has no page after it.
    const followed = new Set(before.filter(other => PAGING.has(other.relation?.kind)).map(other => other.relation.as));
    const open = ["no-next-page-marker", "overlapping"].includes(basis) && before.some(other => other !== earlier && mayPoint(other) && !followed.has(other.n));
    if (forPage && (open || before.some(other => other.asks !== call.asks) || calls.some(other => other.linked !== before && mayLead(other, call)))) return { kind: "unplaced" };
    if (RELATION[basis]) return { kind: basis, as: SAME.has(basis) ? earlier.root : earlier.n };
    const because = UNSURE[basis] ?? UNSURE[earlierPage?.reason ?? earlierPage?.status] ?? "its page information wasn't available";
    return { kind: "unsure", as: earlier.n, because };
}
// Each call with its number, its saved record and its place among the others, in the order fetchPattern reads them.
function numbered(given) {
    const instant = value => Number.isFinite(Date.parse(value)) ? new Date(value) : null;
    const calls = given.map(call => ({ ...call, start: instant(call.startedAt), end: instant(call.source?.completedAt) }))
        .sort((a, b) => (a.start ?? Infinity) - (b.start ?? Infinity) || (a.source?.order ?? 0) - (b.source?.order ?? 0) || a.place - b.place)
        .map((call, at) => ({ ...call, n: at + 1, ...askedFor(call) }));
    const byId = new Map(calls.map(call => [call.toolCallId, call]));
    for (const call of calls) {
        const earlier = byId.get(call.fetchPattern?.repeat?.of), conflict = call.source?.resultEvidence?.statusConflict;
        const before = earlier?.linked ?? [];
        if (earlier) call.relation = relationTo(call, earlier, before, calls);
        call.linked = before;
        before.push(call);
        const repeats = SAME.has(call.relation?.kind);
        call.root = repeats ? call.relation.as : call.n;
        call.operation ??= call.requestedPaths;
        // No recorded end only when neither its time nor its event was kept, as WIRE's own page decides it.
        if (call.outcome === "unknown" && !call.source?.completionEventId && !call.source?.completedAt) call.outcome = "unended";
        call.errors = errorsOf(call);
        call.requestIds = requestIdsOf(call);
        call.hurt = call.outcome === "success" && call.errors.length > 0;
        if (conflict) call.statuses = { "its result's fields": conflict.structured, "its result's text": conflict.text };
        // What makes two calls the same one made again: everything recorded but when it ran.
        const { requestArgs, toolSucceeded, failureEvidence, resultEvidence, apiResults, requestIds, nextPage } = call.source ?? {};
        const recorded = [requestArgs, toolSucceeded, failureEvidence, resultEvidence, apiResults, requestIds, nextPage];
        call.same = repeats && JSON.stringify([call.tool, call.outcome, call.root, recorded, call.responseModel, call.pluginVersion]);
    }
    return calls;
}

// Whether WIRE kept any HTTP status for a call, also one that's no error, that disagrees with another, or that's a returned entry's.
function keptStatus({ source, httpStatus }) {
    const result = source?.resultEvidence, entries = source?.apiResults ?? [];
    const kept = [httpStatus, result?.statusCode, ...entries.map(entry => entry?.statusCode), ...keptWords(source).map(word => word.status)];
    return Boolean(result?.statusConflict) || kept.some(Number.isInteger);
}
// Whether a value may be in the issue: its kind isn't left out, and it holds none of the exact words that are.
const holds = (words, value) => words.some(word => String(value).toLowerCase().includes(word.toLowerCase()));
const shower = ({ out, words }) => (field, value) => value == null || out.has(field) || holds(words, value) ? null : value;
// Everything the person left out goes here, once, before anything is counted or written.
function withoutLeftOut(calls, choices) {
    const show = shower(choices), told = value => value == null ? "none to show" : show("setup", value) ?? "left out";
    return calls.map(call => ({
        ...call,
        operation: show("operation", call.operation),
        service: show("operation", call.serviceReading?.label),
        category: choices.out.has("errorText") || call.outcome !== "failure" ? null : show("errorCodes", CATEGORY[call.kind]),
        statuses: choices.out.has("errorCodes") ? null : call.statuses,
        errors: call.errors.map(error => errorShown(error, choices, show)),
        requestIds: call.requestIds.filter(({ id }) => show("requestIds", id)),
        withheld: !choices.quotes && call.errors.some(error => error.text),
        hasStatus: keptStatus(call),
        hasId: call.requestIds.length > 0,
        model: told(call.responseModel),
        plugin: told(call.pluginVersion),
    }));
}
function errorShown({ owner, status, statusInWords, code, says, text, gap, missing, redacted, partial }, { quotes }, show) {
    const facts = tidy({
        httpStatus: statusInWords && !quotes ? null : show("errorCodes", status),
        code: show("errorCodes", code),
        itsErrorSays: show("errorCodes", says),
        text: quotes ? text : null,
    });
    const removed = !Object.keys(facts).length && (status || code || says);
    const notes = [
        gap && its(missingText(gap)),
        missing,
        text && !quotes ? "its text was withheld from this issue" : removed && "its details were left out",
        facts.text && redacted && "identifying details already hidden",
        facts.text && partial && "WIRE doesn't have the rest",
    ];
    return { owner, ...facts, note: notes.filter(Boolean).join("; ") || null };
}

const several = outcome => outcome.replace(/^has/, "have");
const ended = kind => [call => call.outcome === kind, several(OUTCOME[kind]), call => `${labelOf(call)} ${OUTCOME[kind]}`];
// What the title can rest on, in the order it leads: which calls, then how several and how one of them are said, and after another finding.
const FINDINGS = {
    failure: [call => call.outcome === "failure", "failed"],
    partial: ended("partial"), transport: ended("transport"), unended: ended("unended"), unknown: ended("unknown"),
    entries: [call => call.hurt, "returned an error", call => `${labelOf(call)} completed, but returned an error`],
    again: [call => SAME.has(call.relation?.kind), "had the same recorded request details as an earlier call"],
    next: [call => call.relation?.kind === "next-page", "asked for a next page"],
    unsure: [call => call.relation?.kind === "unsaved" || PAGING.has(call.relation?.kind) && !isA("next", call), "may repeat or continue an earlier call"],
    statuses: [call => call.statuses, "completed with recorded statuses that disagree", call => `${labelOf(call)} completed; its recorded statuses disagree`, "had conflicting recorded statuses (not a separate outcome)"],
    changed: [call => call.relation?.kind === "changed-request", "asked for the same operation as an earlier call, with different recorded details"],
};
const PROBLEMS = ["failure", "partial", "transport", "unended", "unknown", "entries"];
const isA = (kind, call) => Boolean(FINDINGS[kind][0](call));
// `asked`: the kinds the person's question is about, which lead when the record has them. With error codes left out (`out`), it never says there was no error.
function headline(calls, later, asked, ending, out) {
    const kinds = [...new Set([...asked, ...Object.keys(FINDINGS)])], all = count(calls.length, "Work IQ call");
    const groups = kinds.map(kind => [kind, calls.filter(call => isA(kind, call))]).filter(([, own]) => own.length);
    // An early ending comes after what went wrong with a call, and before how calls relate unless the person asked about that.
    const first = groups[0]?.[0];
    if (ending.early && !asked.includes(first) && !PROBLEMS.includes(first)) return { title: `${ending.early} after ${all}`, main: [] };
    if (!first) return { title: `${all} completed${out.has("errorCodes") ? "" : "; WIRE recorded no error"}`, main: [] };
    const [[lead, own], ...rest] = groups, [, many, one] = FINDINGS[lead];
    // Asking the same operation for something else is ordinary: it leads when nothing else does, and one such call shows it.
    const also = rest.filter(([kind]) => PROBLEMS.includes(kind) || !PROBLEMS.includes(lead) && kind !== "changed")
        .map(([kind, list]) => `${count(list.length, kind === "entries" ? "completed call" : "call")} ${list.length === 1 && OUTCOME[kind] || FINDINGS[kind][3] || FINDINGS[kind][1]}`);
    const alike = calls.every(call => labelOf(call) === labelOf(calls[0])), among = alike ? `${calls.length} ${labelOf(own[0])} calls` : all;
    const operation = own.every(call => labelOf(call) === labelOf(own[0])) ? ` (${labelOf(own[0])})` : "";
    const title = lead === "changed" && new Set(own.map(operationOf)).size === 1 ? `The same operation was requested with different recorded details${operation}` : lead === "failure" ? failureTitle(own, calls, later) : one && own.length === 1 ? one(own[0]) : `${own.length} of ${among} ${many}`;
    return { title: `${title}${also.length ? `; also ${listed(also)}` : ""}`, main: lead === "changed" ? own.slice(0, 1) : own };
}
function failureTitle(failed, calls, later) {
    const [first] = failed, alike = failed.every(call => labelOf(call) === labelOf(first)), shared = failed.every(call => call.category === first.category);
    const times = failed.length === 1 ? "" : failed.length === 2 ? " twice" : ` ${failed.length} times`;
    const what = alike ? `${labelOf(first)} failed${times}` : `${failed.length} of ${count(calls.length, "Work IQ call")} failed`;
    const category = shared && first.category ? ` (WIRE's category: ${first.category})` : "";
    return `${what}${category}${later ? `; call ${later.n}, with the same recorded request, completed` : ""}`;
}
// An actual call of this request, after the last of its failures, for the same recorded request.
function laterOf(calls) {
    const failed = calls.filter(call => isA("failure", call));
    return failed.at(-1)?.start && calls.find(call => call.outcome === "success" && !call.hurt && call.start > failed.at(-1).start && failed.every(other => other.root === call.root));
}
// The first later call to the same tool and operation that completed, for each that failed: proof only that a call like it worked later. Calls are
// compared by what was recorded, and one with no recorded start, which is sorted last, has nothing after it.
function laterLike(calls) {
    const failed = Map.groupBy(calls.filter(call => isA("failure", call)), operationOf);
    return [...failed].map(([asked, own]) => own.at(-1).start && calls.find(call => call.outcome === "success" && !call.hurt && operationOf(call) === asked && call.start > own.at(-1).start));
}
// For each operation that failed: a completed match in the same chat but another request, by WIRE's own reading, only when it started after every
// failed call that may have asked for that operation. Calls are compared by what was recorded, before anything was left out.
function outsideOf(failures, calls, hidden, clock) {
    const failed = calls.filter(call => isA("failure", call)), told = new Map();
    for (const { tool, operation, laterInChat } of failures) {
        const at = new Date(laterInChat?.runSpan?.split("/")[0] ?? laterInChat?.laterCallStarted ?? NaN), key = JSON.stringify([tool, operation]);
        const may = call => call.tool === tool && (!operation || !call.paths.length || call.paths.some(path => !path?.startsWith("/") || path === operation));
        const only = call => call.tool === tool && (!operation || call.paths.join() === operation), [first] = failed.filter(only);
        const here = calls.some(call => may(call) && call.outcome === "success" && +call.start === +at);
        if (!first || told.has(key) || here || !failed.filter(may).every(call => call.start && call.start < at)) continue;
        // With this operation left out and another of the same tool's failed too, only a listed call's number says which one this is about.
        const label = labelOf(first), unclear = !first.operation && failed.some(call => call.tool === tool && !only(call));
        const named = failed.find(call => only(call) && !hidden.has(call.n));
        if (unclear && !named) continue;
        const match = unclear ? `${label} call for the same operation as call ${named.n}` : `matching ${failures.length > 1 ? `${label} ` : ""}call`;
        const started = clock.at(at);
        told.set(key, `A later ${match} completed in the same chat, outside this request.${started ? ` It started ${started}.` : ""}`);
    }
    return [...told.values()].join(" ") || null;
}
// One clock for every time in the issue, and the offset of each time it gave. In UTC in place of the `local` one, it's always labelled and gives no
// time or date the local one left out.
function clocks(timeZone, first, show, local) {
    const format = options => new Intl.DateTimeFormat("en-US", { timeZone, ...options }), offsets = new Set();
    const day = format({ year: "numeric", month: "short", day: "numeric" }), time = format({ hour: "numeric", minute: "2-digit", second: "2-digit" });
    const zone = timeZoneName(timeZone), offsetOf = value => format({ timeZoneName: "longOffset" }).format(value).split(", ").at(-1).replace("GMT", "UTC");
    const onDay = value => first && day.format(value) === day.format(first) ? "" : `${day.format(value)}, `;
    const date = () => first && offsets.size && (!local || local.date()) ? show("times", day.format(first)) : null;
    return {
        offsets, date,
        zone: () => !offsets.size ? null : local ? "UTC" : show("times", zone === "UTC" ? zone : `${zone} (${[...offsets][0]})`),
        at: value => {
            if (!value || local && !(local.at(value) && (local.date() || !onDay(value)))) return null;
            const told = show("times", `${onDay(value)}${time.format(value)}`);
            if (told) offsets.add(offsetOf(value));
            return told;
        },
    };
}

// The calls that must be there, and those that keep their own line and time: what the title rests on, the later completion, those the
// person named or asked about, and any a listed one refers to.
function needed(calls, named, asked, ending, out) {
    const later = laterOf(calls), like = laterLike(calls), { title, main } = headline(calls, later, asked, ending, out);
    const about = calls.filter(call => asked.some(kind => kind !== "changed" && isA(kind, call)));
    const must = new Set([...main, ...named, later, ...like, ...about].filter(Boolean).map(call => call.n));
    for (const n of must) if (calls[n - 1].relation?.as) must.add(calls[n - 1].relation.as);
    const referred = calls.filter(call => call.relation?.as && call.relation.as !== call.root).map(call => calls[call.relation.as - 1]);
    const single = new Set([...named, later, ...like, main[0], ...referred].filter(Boolean).map(call => call.n));
    return { must, single, title };
}
// The calls the person named by number, tool or operation.
function namedCalls(calls, asked) {
    const matches = asked.map(name => {
        const n = Number(/^(?:call )?(\d+)$/i.exec(name)?.[1]);
        const names = call => [call.tool, call.tool?.replace(/^workiq-/, ""), call.operation, ...call.paths];
        return calls.filter(call => n ? call.n === n : names(call).includes(name));
    });
    return { own: matches.flat(), missed: asked.filter((_name, at) => !matches[at].length) };
}
// Calls right after each other that are the same call made again, with nothing different about them, share one line. Identical failures
// do only when there's too much to list (`join`).
function runsOf(calls, single, join) {
    const runs = [];
    for (const call of calls) {
        const last = runs.at(-1)?.at(-1), again = call.same && last?.same === call.same && last.n === call.n - 1;
        const routine = (call.outcome === "success" ? !call.hurt : join && isA("failure", call)) && !single.has(call.n) && !single.has(last?.n);
        if (again && routine) runs.at(-1).push(call);
        else runs.push([call]);
    }
    return runs;
}
function lineOf(run, clock, quoted, { hidden, dropped }) {
    const [call] = run, many = run.length > 1, { relation } = call;
    const which = many ? { calls: callsNamed(run).replace("calls ", ""), count: run.length } : { call: call.n };
    const when = many ? { firstStarted: clock.at(call.start), lastStarted: clock.at(run.at(-1).start) } : { started: clock.at(call.start), ended: clock.at(call.end) };
    const kept = call.errors.filter(({ text }) => text && !dropped.has(text));
    // Each text is quoted once, unless a later call can't be led to that one quote: by its call, and by its owner there when the call has several.
    const errors = call.errors.map(({ text, ...error }) => {
        if (dropped.has(text)) return tidy({ ...error, note: [error.note, "its text was left out because it's too long"].filter(Boolean).join("; ") });
        const quote = quoted.get(text);
        if (quote?.found && quote.n !== call.n) return tidy({ ...error, sameTextAs: quote.n, sameTextOwner: quote.owner });
        if (text && !quote?.found) quoted.set(text, { n: call.n, owner: kept.length > 1 ? error.owner : null, found: kept.filter(other => other.owner === error.owner).length === 1 });
        return tidy({ ...error, text });
    });
    return tidy({
        ...which, tool: call.tool, operation: call.operation, service: call.service, ...when,
        outcome: OUTCOME[call.outcome] ?? OUTCOME.unknown, wireCategory: call.category,
        request: hidden.has(relation?.as) ? { ...relation, as: UNLISTED } : relation,
        nextPage: PAGE[call.fetchPattern?.nextPage?.status], statuses: call.statuses, errors, requestIds: call.requestIds,
    });
}
const pointsOn = call => call.fetchPattern?.nextPage?.status === "present";
function countsOf(calls) {
    const outcomeOf = call => call.hurt ? "completed with an error" : OUTCOME[call.outcome] ?? OUTCOME.unknown;
    const groups = Map.groupBy(calls, call => JSON.stringify([outcomeOf(call), call.tool, call.operation]));
    return [...groups.values()].map(own => tidy({
        count: own.length, outcome: outcomeOf(own[0]), tool: own[0].tool, operation: own[0].operation,
        indicatedAnotherPage: own.filter(pointsOn).length || null,
    }));
}

/** The one list of what happened. The JSON is this, and the text is written from it. `hidden` calls are counted instead of listed. */
function factsOf(account, calls, choices, need, given, local) {
    const show = shower(choices), { hidden, join } = given, shown = calls.filter(call => !hidden.has(call.n));
    const first = shown.map(call => call.start ?? call.end).find(Boolean), clock = clocks(local ? "UTC" : account.timeZone, first, show, local), quoted = new Map();
    const lines = runsOf(shown, need.single, join).map(run => lineOf(run, clock, quoted, given)), outside = outsideOf(account.failures, calls, hidden, clock);
    // One offset can't stand for times on both sides of a clock change: then it's all written again in UTC.
    if (!local && clock.offsets.size > 1) return factsOf(account, calls, choices, need, given, clock);
    return {
        calls: lines,
        ...tidy({
            title: need.title, date: clock.date(), timeZone: clock.zone(),
            numbering: shown.every(call => call.start) ? null : "in the order they started; those with no recorded start come last",
            notListed: countsOf(calls.filter(call => hidden.has(call.n))),
            laterOutsideRequest: outside,
            ended: endedOf(account.ending, choices, show),
            setup: choices.out.has("setup") ? null : {
                app: show("", account.app) ?? "left out",
                copilotVersionAtChatStart: show("", account.copilotVersion) ?? "left out",
                model: perCall(calls, call => call.model),
                ...(account.requestModel && { requestModel: show("", account.requestModel) ?? "left out" }),
                workIqPluginVersionAtCallStart: perCall(calls, call => call.plugin),
            },
            notKnown: gapsOf(calls, choices),
        }),
    };
}
// Copilot's own error text about the ending is a quoted error too.
function endedOf({ plain, record, codes }, { quotes }, show) {
    if (record && quotes) return `${plain} WIRE's record: ${inQuotes(record)}`;
    const said = codes.map(code => show("errorCodes", code)).filter(Boolean).join(", ");
    return show("", said ? `${plain.replace(/\.$/, "")} (${said}).` : plain);
}
// What the record leaves open. A fact the person left out is never called missing.
function gapsOf(calls, { out }) {
    const failed = calls.filter(call => isA("failure", call)), done = calls.filter(call => call.outcome === "success");
    const [unended, unknown, partial] = ["unended", "unknown", "partial"].map(outcome => calls.filter(call => call.outcome === outcome));
    const withheld = calls.filter(call => call.withheld);
    const noStatus = call => !out.has("errorCodes") && !call.hasStatus, noId = call => !out.has("requestIds") && !call.hasId;
    const lacks = [
        [call => noStatus(call) && noId(call), "HTTP status or Work IQ request ID"],
        [call => noStatus(call) && !noId(call), "HTTP status"],
        [call => !noStatus(call) && noId(call), "Work IQ request ID"],
    ].map(([test, words]) => [failed.filter(test), words]).filter(([own]) => own.length);
    return [
        !calls.some(call => PROBLEMS.some(kind => isA(kind, call))) && "What looked wrong. A completed call doesn't show that the answer was right.",
        failed.length && `Why ${callsNamed(failed)} failed, beyond what's listed here.`,
        withheld.length && `The recorded error text for ${callsNamed(withheld)}, which was withheld from this issue.`,
        partial.length && `Which part of ${callsNamed(partial)} didn't complete.`,
        unended.length && `Whether ${callsNamed(unended)} finished. WIRE has no recorded end for ${unended.length === 1 ? "it" : "them"}.`,
        unknown.length && `What ${callsNamed(unknown)} returned. WIRE has no outcome recorded for ${unknown.length === 1 ? "it" : "them"}.`,
        done.length && `Whether ${callsNamed(done)} returned everything asked for. WIRE compares requests, not results.`,
        ...lacks.map(([own, words]) => `WIRE has no ${words} to show for ${callsNamed(own)}.`),
    ].filter(Boolean);
}

const OWNER = { call: "The call's error", detail: "A detail of the call's error", result: "Its result's error", "result detail": "A detail of its result's error" };
// The same owners, after "call 1's".
const OWNED = { call: "own error", detail: "error detail" };
function errorText({ owner, httpStatus, code, itsErrorSays, text, sameTextAs, sameTextOwner: from, note }) {
    const name = OWNER[owner] ?? `${owner[0].toUpperCase()}${owner.slice(1)}'s error`;
    const facts = [
        httpStatus && `HTTP ${httpStatus}`, code && `code ${code}`, itsErrorSays && `its error says ${itsErrorSays}`,
        text && inQuotes(text), sameTextAs && `same text as call ${sameTextAs}${from ? `'s ${OWNED[from] ?? from}` : ""}`, note,
    ];
    return `${name}: ${facts.filter(Boolean).join(", ")}`;
}
const WHOSE = { call: "for the call", unclear: "recorded with the error, WIRE can't tell whose" };
const idText = ({ owner, id }) => `Work IQ request ID ${WHOSE[owner] ?? `for ${owner}`}: ${id}`;
function whenText({ started, ended, firstStarted, lastStarted }) {
    const from = firstStarted ?? started, to = lastStarted ?? ended, half = value => value.slice(-3);
    if (!firstStarted !== !lastStarted) return `, the ${firstStarted ? "first" : "last"} started ${firstStarted ?? lastStarted}`;
    if (!from) return ended ? `, ended ${ended}` : "";
    const range = to ? `${half(from) === half(to) ? from.slice(0, -3) : from} to ${to}` : from;
    return `,${to && !firstStarted ? "" : " started"} ${range}`;
}
const statusText = statuses => Object.entries(statuses).map(([where, status]) => `${where} ${where.endsWith("s") ? "say" : "says"} HTTP ${status}`).join("; ");
function callText(line, { title, calls }) {
    const { count: many, request, errors = [], requestIds = [] } = line, [only] = errors;
    // A repeat of the same call that failed the same way says both once, when both errors are the calls' own.
    const twin = errors.length === 1 && request?.kind === "same-request" && only.sameTextAs === request.as && Object.keys(only).length === 2 && only.owner === "call"
        && calls.find(other => other.call === request.as)?.errors.some(error => error.owner === "call" && error.text);
    const category = line.wireCategory && !title.includes(line.wireCategory) ? ` (WIRE's category: ${line.wireCategory})` : "";
    const which = many ? `**Calls ${line.calls}** (${many} calls)` : `**Call ${line.call}**`;
    const facts = [
        `- ${which}${whenText(line)}: ${labelOf(line)}${line.service ? ` (${line.service})` : ""} ${line.outcome}${category}.`,
        twin && `Same recorded request details and same error text as call ${request.as}.`,
        request && !twin && `${capital(RELATION[request.kind][1](request.as === UNLISTED ? UNLISTED : `call ${request.as}`, request.because))}.`,
        line.nextPage && `${many ? "Each" : "Its"} result ${line.nextPage === "indicated" ? "indicated another page" : "had no next-page marker"}.`,
        line.statuses && `Its recorded statuses disagree: ${statusText(line.statuses)}.`,
    ];
    const told = [...(twin ? [] : errors.map(errorText)), ...requestIds.map(idText)];
    if (told.length === 1) facts.push(told.pop());
    return [facts.filter(Boolean).join(" "), ...told.map(text => `  - ${text}`)].join("\n");
}
function setupText({ app, copilotVersionAtChatStart: version, model, requestModel, workIqPluginVersionAtCallStart: plugin }, all) {
    const which = all === 1 ? "the call" : all === 2 ? "both calls" : `all ${all} calls`;
    return `**Setup:** ${app}. Copilot version when the chat started: ${version}. Model for ${which}: ${model}. ${requestModel ? `Model recorded for the request: ${requestModel}. ` : ""}`
        + `Work IQ plugin version at WIRE's check when each call started: ${plugin}.`;
}
// How many calls aren't listed, each outcome on its own.
function countedText(rest) {
    const pages = (own, all) => !own ? "" : ` (${all === 1 ? "its result" : own === all ? "each result" : `${own} of their results`} indicated another page)`;
    return [...Map.groupBy(rest, call => call.outcome)].map(([outcome, own]) => {
        const all = own.reduce((sum, call) => sum + call.count, 0);
        const calls = own.map(call => `${call.count} ${labelOf(call)}${pages(call.indicatedAnotherPage, call.count)}`);
        return `${count(all, "more call")} ${all === 1 ? outcome : several(outcome)} and ${all === 1 ? "isn't" : "aren't"} listed: ${listed(calls)}.`;
    }).join(" ");
}
function textOf(facts) {
    const rest = facts.notListed ?? [], all = [...facts.calls, ...rest].reduce((sum, line) => sum + (line.count ?? 1), 0);
    const dated = [facts.date && `${facts.date}.`, facts.timeZone && `Times are ${facts.timeZone}.`, `Calls are numbered ${facts.numbering ?? "in the order they started"}.`];
    return [
        `## ${facts.title}`,
        dated.filter(Boolean).join(" "),
        `**What happened**\n${facts.calls.map(line => callText(line, facts)).join("\n")}`,
        countedText(rest),
        facts.laterOutsideRequest,
        facts.ended && `**How it ended:** ${facts.ended}`,
        facts.setup && setupText(facts.setup, all),
        `**What isn't known**\n${facts.notKnown.map(text => `- ${text}`).join("\n")}`,
    ].filter(Boolean).join("\n\n");
}
// The facts as the JSON names them.
const wordOf = ({ kind, ...link }) => ({ relation: RELATION[kind][0], ...link });
const named = facts => ({ ...facts, calls: facts.calls.map(line => line.request ? { ...line, request: wordOf(line.request) } : line) });
// One call to a line, so the JSON stays readable and short.
function jsonOf(facts) {
    const { title, date, timeZone, numbering, calls, ...rest } = named(facts);
    const print = facts => Object.entries(tidy(facts)).map(([key, value]) => ` ${JSON.stringify(key)}: ${JSON.stringify(value)}`);
    const lines = calls.map(line => `  ${JSON.stringify(line)}`).join(",\n");
    const body = [...print({ title, date, timeZone, numbering }), ` "calls": [\n${lines}\n ]`, ...print(rest)];
    return `\`\`\`json\n{\n${body.join(",\n")}\n}\n\`\`\``;
}

const ISSUE_LEAD = "WIRE's issue, ready to post now as your reply, as written: the user never sees this result. "
    + "Keep \"For you\" and anything they add outside the copy, without what they left out. "
    + "For each change, read again with `leaveOut` or `include`; never edit or rewrap an earlier copy. Post it before task_complete.";
/** No issue, and why in plain words that repeat nothing the person left out. */
export const noIssue = (interactionId, why) => ({
    responseType: "value", issue: "none", interactionId, answer: `No issue was prepared: ${why}. Tell them, and offer no report or text of your own as the issue.`,
});

// For each request, its last result that indicated another page, when no later call asked for one after it. Calls that may repeat each
// other, but whose details weren't saved, count as one request here, and so do pages WIRE can't place that asked for the same thing.
function lastPages(calls) {
    const request = new Map(), last = new Map(), asked = new Map();
    for (const call of calls) {
        const { kind, as } = call.relation ?? {};
        request.set(call.n, kind === "unsaved" ? request.get(as) : kind === "unplaced" ? call.asks : request.get(call.root) ?? call.root);
        if (PAGING.has(kind) && as) asked.set(request.get(as), call.n);
        if (pointsOn(call)) last.set(request.get(call.n), call.n);
    }
    return [...last].filter(([own, n]) => !(asked.get(own) > n)).map(([, n]) => n);
}
// What gives way when it's too long, first to last: ordinary calls and repeats, those about pages after the rest; the separate lines of
// identical failures; whole quotes, the longest first and the finding's last; then unrelated odd calls and last pages.
function givingWay(calls, must) {
    const spare = calls.filter(call => !must.has(call.n)).reverse(), ordinary = call => call.outcome === "success" && !call.hurt && !call.statuses;
    const aboutPages = call => pointsOn(call) || PAGING.has(call.relation?.kind) || call.relation?.kind === "same-page";
    const ranks = new Map(calls.map(call => [call.n, !ordinary(call) ? 2 : aboutPages(call) ? 1 : 0]));
    // A call stays at least as long as any later one that refers to it.
    for (const { n, relation } of calls.toReversed()) if (relation?.as) ranks.set(relation.as, Math.max(ranks.get(relation.as), ranks.get(n)));
    // A last page stays too, without holding on to every page before it.
    for (const n of lastPages(calls)) ranks.set(n, 2);
    const hide = spare.map(call => ({ rank: ranks.get(call.n), hide: call.n })).sort((a, b) => a.rank - b.rank);
    const textsOf = own => [...new Set(own.flatMap(call => call.errors.map(error => error.text)).filter(Boolean))].sort((a, b) => b.length - a.length);
    const texts = [...new Set([...textsOf(calls.filter(call => !must.has(call.n))), ...textsOf(calls)])];
    return [...hide.filter(step => step.rank < 2), { join: true }, ...texts.map(drop => ({ drop })), ...hide.filter(step => step.rank === 2)];
}
/** The issue as the tool returns it: the text or the JSON, then what's only for the person. */
export function issueAnswer({ issueJsonAsked }, { interactionId, account, choices }, fits) {
    const all = numbered(account.calls), picked = namedCalls(all, [...choices.named]), calls = withoutLeftOut(all, choices);
    const need = needed(calls, picked.own, [...choices.topics].flatMap(topic => TOPICS[topic] ?? []), account.ending, choices.out);
    const steps = givingWay(calls, need.must);
    const built = size => {
        const given = steps.slice(0, size), of = kind => new Set(given.map(step => step[kind]).filter(Boolean));
        return factsOf(account, calls, choices, need, { hidden: of("hide"), dropped: of("drop"), join: of("join").size > 0 });
    };
    const answer = (facts, json) => ({
        responseType: "value", issue: "prepared", interactionId, finding: facts.title, reply: ISSUE_LEAD,
        answerBlock: `${json ? jsonOf(facts) : textOf(facts)}\n\n---\n**For you, not part of the issue**\n${forYou(account, choices, picked.missed.filter(name => !holds(choices.words, name)))}`,
    });
    // Ordinary completed calls fill an issue only up to 30 lines. The text and the JSON always hold the same evidence, so both have to fit.
    const ordinary = steps.findIndex(step => step.join);
    const fit = size => {
        const facts = built(size);
        return (facts.calls.length <= 30 || size >= ordinary) && [false, true].every(json => fits(answer(facts, json)));
    };
    let low = 0, high = steps.length;
    if (!fit(high)) return noIssue(interactionId, "what has to be in it is too long for one issue");
    while (low < high) {
        const middle = low + high >> 1;
        if (fit(middle)) high = middle;
        else low = middle + 1;
    }
    const facts = built(low), values = [];
    JSON.stringify(named(facts), (_key, value) => (typeof value === "object" || values.push(value), value));
    // An exact word that can't be taken out means no issue, never one that still has it.
    if (holds(choices.words, [textOf(facts), ...values].join("\n"))) return noIssue(interactionId, "some exact words the person left out can't be taken out of it. You can ask in a new chat");
    return answer(facts, issueJsonAsked);
}
function forYou({ request, link }, { out, words, quotes }, missed) {
    const fields = Object.keys(FIELDS).filter(field => field === "errorText" ? !quotes : out.has(field)).map(field => FIELDS[field]);
    const left = listed([...fields, words.length && "some exact words"].filter(Boolean));
    return [
        "Check it before you share it, especially quoted errors: they can hold names. Nothing was filed.",
        `Left out so far in this chat: ${left || "nothing"}. Undoing an instruction removes it. After a restart, check this list before sharing. To add omitted details, copy them from WIRE yourself.`,
        "It doesn't say what you expected. Add that in your own words when you file it.",
        missed.length && `WIRE found no call in this request matching: ${missed.join(", ")}.`,
        `Original request: ${[request, link && `[Open in WIRE](${link})`].filter(Boolean).join(" · ") || "not available"}`,
    ].filter(Boolean).map(text => `- ${text}`).join("\n");
}
