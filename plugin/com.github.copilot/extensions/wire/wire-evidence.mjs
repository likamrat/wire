import { denial, entriesInOrder, entryErrors, entryFacts, errorIn, inRoomOf, kept, keptWords, laidOutFrom, NO_EFFORT, pointed, summaryOf } from "./wire-entry-errors.mjs";
import { ADVICE, ALL_PAGES, allOutcomes, asBefore, callTiming, callTimings, choicesFit, cutoffCounts, dayLabel, ENDING, entryNote, entryNoteOf, failureTotals, failuresByReason, groupAdvice, groupWords, historyOf, holdsErrors, messageStatusOf, missingText, MORE, movedOn, overviewSizes, periodLabel, rateComparison, REASON_CODES, reasonLines, requestedDays, returnedEntries, returnedFacts, saidOf, selectedFailureFor, SILENT, singleFailureGroup, spanEnds, splitBucket, supportError, supportList, SURFACES, timeZoneName, UNCOUNTED, withCompletion, WORDS, yearLong, zonedTime } from "./wire-guidance.mjs";
// Read access to WIRE's recorded evidence for the WIRE agent's tools.
// WIRE applies dates, access rules and counts; this module only reshapes its answer.
import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { noIssue } from "./wire-issue.mjs";
import { issueChoices } from "./wire-issue-choices.mjs";
import { timeAsked } from "./wire-request-time.mjs";
import { TREND_MEASURES, safeView, views } from "./wire-views.mjs";
import { scopedDeckRequest } from "./deck-consent.mjs";
import { evalCharts, svgBars, CASE_SHAPE, checkEvalCases, evalAnalysis, evalSummary, fillEvidence, promptRuns, renderEvalCases, verbatimCases } from "./wire-evals.mjs";

const CAPABILITY = /^[a-f0-9]{64}$/;
// Only fixed read routes may appear in error details, never URLs, headers or request bodies.
const READ_PATHS = new Set(["/api/session", "/api/snapshot", "/api/interaction/client-ids", "/api/collection/status",
    "/api/trends", "/api/period-comparison", "/api/search/query", "/api/report-drafts/list"]);
// A lost acknowledgment isn't a refusal. Stop before another edit could create a second draft.
const unconfirmedDraft = cause => Object.assign(new WireToolError("wire_draft_unconfirmed", "WIRE couldn't confirm the report draft change."), {
    next: "Check the draft in Reports before making another change.", cause,
});
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const SHOWN_MESSAGE = new Set(["recorded", "redacted"]);
const WORKIQ_SETUP = /\bwork ?iq\b[^.?!]*\b(versions?|address(es)?|endpoints?|urls?|servers?|plugins?|connectors?|sdks?)\b|\b(versions?|address(es)?|endpoints?|urls?|servers?|plugins?|connectors?|sdks?)\b[^.?!]*\bwork ?iq\b|\bmcp\b/i;
// How often, and for how long, a search retired by new activity is asked again before saying it couldn't finish.
const SEARCH_ASKS = 10, SEARCH_RETRY_MS = 90000;

const CHOOSE = "Ask which one with ask_user: `opening`, then each choice's `label` with its link (`evidenceUrl`) on its own line, and the labels as options. Say nothing else about any request, and never pick one yourself. Then call wire_get_interaction with the chosen one's `next`, exactly as given. If you can't ask, that question is your whole reply.";
export class WireToolError extends Error {
    constructor(code, message) { super(message); this.code = code; }
}

export function localTimeContext() {
    const options = Intl.DateTimeFormat().resolvedOptions();
    return { timeZone: options.timeZone || "UTC", locale: options.locale || "en-US" };
}

function civilDay(date, timeZone) {
    return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
}

function shiftDay(day, delta) {
    const date = new Date(`${day}T00:00:00Z`);
    date.setUTCDate(date.getUTCDate() + delta);
    return date.toISOString().slice(0, 10);
}

const monthDay = day => dayLabel(day);
// A trend split per series steps through buckets of its own unit: a day, a Monday-start week or a calendar month.
const nextBucket = (start, unit) => unit === "day" ? shiftDay(start, 1) : unit === "week" ? shiftDay(start, 7)
    : new Date(Date.UTC(Number(start.slice(0, 4)), Number(start.slice(5, 7)), 1)).toISOString().slice(0, 10);

// A chart label for a time bucket: the days it actually covers inside the period, and whether it's a full bucket.
// A week cut off by the period's start or end, or a bucket that runs through today, is partial and says so.
// In a period of a year or more (`years`), month-days repeat, so each label carries its year.
export function bucketLabel({ from, to, full, today, years = false }) {
    const days = from === to ? dayLabel(from, years)
        : from.slice(0, 7) === to.slice(0, 7) ? `${monthDay(from)}–${Number(to.slice(8))}${years ? `, ${from.slice(0, 4)}` : ""}`
        : years ? spanEnds(from, to, true).join("–") : `${monthDay(from)}–${monthDay(to)}`;
    const partial = !full || to >= today;
    return { from, to, label: partial ? `${days} (${to >= today ? "so far" : "partial"})` : days, partial };
}

// A period is either explicit local dates or the last N days, today included.
export function periodFilters({ from, to, days } = {}, { now, timeZone }) {
    for (const value of [from, to]) {
        if (value !== undefined && !DAY.test(value)) throw new WireToolError("invalid_period", "Use dates as YYYY-MM-DD.");
    }
    if (from !== undefined || to !== undefined) {
        if (from && to && from > to) throw new WireToolError("invalid_period", "The start date is after the end date.");
        return { ...(from && { from }), ...(to && { to }) };
    }
    const span = days ?? 7;
    if (!Number.isInteger(span) || span < 1 || span > 366) throw new WireToolError("invalid_period", "Use between 1 and 366 days.");
    const today = civilDay(now, timeZone);
    return { from: shiftDay(today, 1 - span), to: today };
}

// "This week" is the calendar week so far, whatever period the model passed for it, so WIRE (not the model's reading) decides when
// that week is nearly empty and the last 7 days answer it instead.
const WEEK_TOOLS = new Set(["wire_find_failures", "wire_query", "wire_trends"]);
// Tools that take one period as days or from/to.
const PERIOD_TOOLS = new Set(["wire_find_failures", "wire_query", "wire_trends", "wire_eval_patterns", "wire_save_findings_deck"]);
// Only a period relative to now ("this week", "this month", "today", "so far") may be answered with the last 7 days when it's
// nearly empty, and the answer says so; a day or range the user named is always answered as named, even when it's empty.
const RELATIVE = /\b(this|so far this) (week|month)\b|\btoday\b|\bso far\b/i;
// A question about how long calls take: its answer gives times only, never a failure list it didn't ask for.
const TIMING_WORDS = /\bhow long\b|\b(slow|slowest|slower|fast|faster|fastest|latency|duration|durations|response times?)\b/i;
const CALL_COUNTS = /\b(?:calls|call[ -]counts?)\b/i;
const COST_WORDS = /\b(costs?|costing|prices?|pricing|priced|dollars?|spend|spent|spending|money|bill|billed|billing|charged?|expensive|cheap)\b|\$/i;
const SPLIT_WORDS = /\b(models?|authors?|tools?|agents?|services?|by|per|each|which|who|whose|breakdown|break (it )?down|split|compare)\b/i;
const MEASURES = /\b(?:rates?|percent(?:age)?s?|shares?|proportions?|how (?:many|often|frequently)|counts?|charts?|plots?|graphs?|compar\w*|versus|vs)\b/i;
const PERIOD_WORDS = /\b(today|yesterday|tonight|week|weekend|month|quarter|year|days?|since|ago|lately|recently|this|last|past|previous|(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*|\d{4}|\d{1,2}\/\d{1,2})\b/i;
const TOO_FEW_CALLS = 5;
// A period the user named exactly (a number of days, a month by name, a date) has one reading: WIRE names no other reading of it.
// "Last week", "last month", "lately" or no period at all still can be read two ways.
const NAMED_PERIOD = /\b(?:last|past|previous)\s+\d{1,3}\s+days?\b|\b(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may(?=\s+\d)|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b|\b\d{4}-\d{2}-\d{2}\b|\b\d{1,2}\/\d{1,2}\b/i;
// A question asked as yes or no ("Is WIRE up to date?"); a request phrased as a question ("Can you set up WIRE?") isn't one.
const YES_NO = /^\s*(am|is|are|was|were|do|does|did|has|have|had)\b/i;
const COPILOT_WORDS = { limits: /\bcontext (window|size|limit)s?\b|\b(large[- ]?result|result[- ]size|file) (limit|threshold)s?\b|\blimits?\b[^.?]*\b(context|large|file)\b/i, file: /\b(saved|written|put|stored)\b[^.?]*\bfiles?\b|\bfiles? instead\b|\btoo (large|big)\b|\blarge results?\b/i, context: /\bcontext\b|\bhow full\b|\bchats? (was |were |got )?full\b/i,
    failure: /\bcopilot('s)? (own )?(failure|error)s?\b|\bfailure types?\b/i, version: /\bcopilot (cli |app )?versions?\b|\bversions? of (the )?copilot\b|\b(cli|app) versions?\b/i, effort: /\beffort\b|\breasoning (level|setting)s?\b/i,
    experiment: /\bexperiments?\b|\bflights?\b|\btreatments?\b|\bA\/B\b|\bvariants?\b/i };
// Which recorded dimension a period question about how its requests ran asks about, first match wins, so its chart follows that
// dimension rather than the default breakdown by tool or service.
const DIMENSION_WORDS = [["fetch", /\bnext page\b|\bpag(e|ed|es|ing) through\b|\bpaging\b|\bsame data\b|\bfetch(ed|es|ing)?\b[^.?]*\bagain\b/i],
    ["agents", /\bsub-?agents?\b|\bmain agent\b|\bwhich agents?\b/i],
    ["changes", /\btrim(s|med|ming)?\b|\bcompact(ed|ion|ing)?\b|\bswitch(es|ed|ing)?\b[^.?]*\bmodels?\b|\bmodel switch/i],
    ["endedBy", /\bwho (ended|stopped|cancell?ed)\b/i],
    ["endings", /\bend\s*\?*\s*$|\bended\b|\bstopped\b(?!\s+working)/i]];
// What the model says the person asked for (a tool's `asked`, or `about` for one request), in WIRE's own facet names. When it is
// given, it decides these parts of the answer, whatever words the question used; WIRE reads the words only when it isn't.
const DECLARED = {
    wire_eval_patterns: (asked, input, read) => {
        if (read.caseAftermath) return { requestRetryAsked: asked.has("requests") || undefined };
        // Records and rates describe how to present the subject, not which calls to count.
        const retry = asked.has("retry") || ((asked.has("calls") || asked.has("rates")) && read.retryAsked);
        const byCall = !asked.has("followUp") && !asked.has("quality");
        return { retryAsked: retry || undefined, followUpAsked: asked.has("followUp") || undefined, qualityAsked: asked.has("quality") || undefined,
            requestRetryAsked: asked.has("requests") || undefined, clarifyRetryUnit: undefined,
            outcomeRates: asked.has("rates") && !retry && byCall && !asked.has("requests") && !input.authors || undefined,
            retrySummary: retry && byCall && !asked.has("calls") || undefined,
            incidentAsked: retry && byCall && !asked.has("rates") || undefined };
    },
    wire_find_failures: asked => {
        const values = ["requestId", "code", "time"].filter(value => asked.has(value));
        return { overviewAsked: asked.has("overview") || undefined, reportAsked: asked.has("report") || undefined, errorsAsked: asked.has("errors") || undefined,
            valueAsked: values.length ? values : undefined, supportId: values.length === 1 && values[0] === "requestId" || undefined,
            failureScope: asked.has("one") ? "one" : asked.has("list") ? "period" : undefined };
    },
    wire_query: asked => {
        const dimension = asked.has("afterLargeResult") ? "paging" : ["paging", "endings", "endedBy", "agents", "changes"].find(item => asked.has(item));
        const copilot = ["file", "limits", "context", "copilotFailure", "version", "effort", "experiment"].filter(item => asked.has(item))
            .map(item => item === "copilotFailure" ? "failure" : item);
        return { linkOnly: asked.has("link") || undefined, about: asked.has("timing") ? "timing" : undefined, dimension: dimension === "paging" ? "fetch" : dimension,
            countAsked: dimension && asked.has("count") || undefined, afterAsked: dimension === "paging" && asked.has("afterLargeResult") || undefined,
            breakdownOnly: asked.has("breakdown") || undefined, failedAsked: asked.has("failures") || undefined, copilotAsked: copilot.length ? copilot : undefined };
    },
    // A usageBy the model passed is itself what was asked: it stays.
    wire_trends: (asked, input, read) => ({ changeAsked: asked.has("change") || undefined, costAsked: asked.has("cost") || undefined,
        countsAsked: asked.has("counts") || !asked.size && read.compareVolumeSuccess && read.countsAsked || undefined,
        failedAsked: asked.has("failures") || undefined, tokenSplit: asked.has("tokenSplit") || undefined,
        usageBy: input.usageBy }),
    wire_compare: asked => ({ movement: asked.has("largestDecline") ? "largestDecline" : asked.has("largestRise") ? "largestRise" : undefined }),
    wire_collection_status: asked => ({ coverageAsked: asked.has("coverage") || undefined, setupAsked: asked.has("setup") || undefined,
        workIqAsked: asked.has("workIqPlugin") || asked.has("sdk") || asked.has("version") || undefined, sdkAsked: asked.has("sdk") || undefined,
        pluginAndSdk: asked.has("sdk") && asked.has("workIqPlugin") || undefined, versionOnly: asked.has("version") && !asked.has("sdk") || undefined }),
    wire_get_interaction: asked => ({ ...Object.fromEntries(Object.entries(ABOUT_FLAGS).map(([facet, flag]) => [flag, asked.has(facet) || undefined])),
        // A failure asked about is also one the answer mentions; a page marker is a paging question.
        failureMentioned: asked.has("failure") || asked.has("copilotFailure") || undefined, pageAsked: asked.has("paging") || asked.has("pageMarker") || undefined }),
};
const ABOUT_FLAGS = { effort: "effortAsked", ids: "idsAsked", workIqPlugin: "workIqAsked", experiment: "experimentAsked", tokens: "tokensAsked",
    ending: "endingAsked", timing: "timingAsked", elapsed: "elapsedAsked", entries: "entriesAsked", reasoning: "reasoningAsked",
    failure: "failureAsked", paging: "pageAsked", run: "runAsked", chatErrors: "chatErrorsAsked", textSize: "textSizeAsked", requestContext: "requestContextAsked",
    resultMetadata: "resultMetadataAsked", completion: "completionAsked", replyAvailability: "replyAvailabilityAsked", modelDetails: "modelDetailsAsked",
    usageDetails: "usageDetailsAsked", unkept: "unkeptAsked", copilotFailure: "copilotFailureAsked", pageMarker: "pageMarkerAsked" };
export function calendarWeek(name, input, words, evidence) {
    // An issue covers the whole request: no word of the question narrows the read.
    if (name === "wire_get_interaction" && (input.issueAsked || input.issueJsonAsked)) return input;
    let read = readWords(name, input, words, evidence);
    if (name === "wire_get_interaction") {
        // A failure timing read can supply both clocks without assuming which one the question starts from.
        const failure = input.failureAsked || input.copilotFailureAsked || read.failureMentioned;
        const timing = input.timingAsked || input.elapsedAsked || read.timingAsked || read.failureClock || /\b(?:interval|how far|seconds?|milliseconds?|minutes?|time)\b/i.test(words);
        const anchor = /\b(?:into|after|since|from|between)\b/i.test(words) && /\b(?:request|prompt|message|interaction|asking|asked|submitting|submitted)\b/i.test(words);
        if (failure && timing && !/\b(?:final (?:answer|response|reply)|end[- ]to[- ]end)\b/i.test(words)) {
            if (anchor && (!input.asked || input.asked.some(topic => ["failure", "copilotFailure", "timing", "elapsed", "completion"].includes(topic))))
                read = { ...read, failureOffsetAsked: true };
            else if (input.asked ? input.timingAsked && (input.failureAsked || input.copilotFailureAsked) : !read.elapsedAsked)
                read = { ...read, failureBoundaries: true };
        }
    }
    if (!DECLARED[name] || !Array.isArray(input?.asked)) return read;
    const flags = DECLARED[name](new Set(input.asked), input, read);
    const kind = name === "wire_eval_patterns" && flags.retryAsked && !read.kind && !read.rateClasses ? { kind: "failed" } : {};
    // With a declared list, a split measure the model passed is the measure: its words no longer override it.
    const measure = name === "wire_trends" && input.splitMeasure ? { splitMeasure: input.splitMeasure, countsAsked: input.splitMeasure === "calls" || flags.countsAsked,
        failedAsked: ["failures", "failureRate"].includes(input.splitMeasure) || flags.failedAsked } : {};
    const merged = { ...read, ...flags, ...kind, ...measure };
    for (const key of Object.keys(flags)) if (merged[key] === undefined) delete merged[key];
    // The topics as given, for a read that has to be made again once a request is chosen.
    return name === "wire_get_interaction" ? Object.defineProperty(merged, "asked", { value: input.asked, enumerable: false }) : merged;
}
function readWords(name, input, words, evidence) {
    if (name === "wire_save_findings_deck" && /\b(power\s?point|pptx?)\b/i.test(words ?? "")) return { ...input, powerPointAsked: true };
    if (name === "wire_compare" && input.groupBy && /\b(tools?|services?|operations?|groups?|models?)\b/i.test(words ?? "")) {
        const down = /\b(worse|declin\w*|drop\w*|fell|decreas\w*)\b/i.test(words), up = /\b(better|improv\w*|rose|increas\w*)\b/i.test(words);
        if (down !== up && /\b(which|most|largest|biggest|rank\w*)\b/i.test(words)) input = { ...input, movement: down ? "largestDecline" : "largestRise" };
    }
    if (name === "wire_query" && /\b(link|url)\b/i.test(words ?? "")
        && !/\b(and|also|chart|breakdown|compare|how|why|list|summari[sz]e|summary|percent(age)?|rates?|counts?|totals?|which|when|what (failed|worked|happened))\b/i.test(words))
        input = { ...input, linkOnly: true };
    if (name === "wire_query" && /\bthis week\b/i.test(words ?? "")) input = { ...input, currentWeek: true };
    if (name === "wire_query" && words && scopedDeckRequest(words)) input = { ...input, scopedDeck: true };
    if (name === "wire_query" && TIMING_WORDS.test(words ?? "") && !/\b(fail|failed|failures|errors?)\b/i.test(words ?? "")) input = { ...input, about: "timing" };
    if (PERIOD_TOOLS.has(name) && NAMED_PERIOD.test(words ?? "")) input = { ...input, periodNamed: true };
    // A period the user's words don't mention at all (a suggestion they picked from an earlier answer) is the one the model was given:
    // there's no wording of the user's to read another way.
    else if (PERIOD_TOOLS.has(name) && words && !PERIOD_WORDS.test(words) && (input.days || input.from || input.to || name === "wire_eval_patterns")) input = { ...input, periodNamed: true };
    // "The last N days" is WIRE's last N days, today included, whatever window a model worked out for it (one day more, a week lined up
    // to a Monday): dates ending today within a week of N days become that N-day window. A narrower look inside it (one day) stays.
    const [n] = requestedDays(words);
    if (PERIOD_TOOLS.has(name) && n >= 1 && n <= 366 && input.from && input.to && evidence?.thisWeek) {
        const today = evidence.thisWeek().to, span = Math.round((Date.parse(`${input.to}T00:00:00Z`) - Date.parse(`${input.from}T00:00:00Z`)) / 86400000) + 1;
        if (input.to === today && span !== n && Math.abs(span - n) <= 7) {
            const { from: _from, to: _to, ...rest } = input;
            input = { ...rest, days: n };
        }
    }
    // A question about Copilot's own record of the calls (results saved to a file, how full the chat was, Copilot's failure types, its
    // version or the chats' effort setting): answered from WIRE's period reading of those facts.
    // A question about calls tried again after a problem: the answer leads with WIRE's own figures for it, pattern by pattern.
    if (name === "wire_eval_patterns" && /\btr(y|ied|ying)\b[^.?]*\bagain\b|\bretr(y|ied|ies|ying)\b|\bcalled again\b|\bsame call\b|\b(?:next matching|repeated) calls?\b|\bcalls?\b[^.?!]*\b(?:repeated|ran again|called again)\b/i.test(words ?? "")) input = { ...input, retryAsked: true };
    // The model says, by its repeatTimes argument, that the person asked when the failed calls were tried again (the times or dates
    // of the repeats): that is a question about calls tried again after a failure, whatever its words.
    if (name === "wire_eval_patterns" && input.repeatTimes === true) input = { ...input, retryAsked: true, ...(!input.kind && { kind: "failed" }) };
    if (name === "wire_eval_patterns" && words) {
        // Asking for each candidate's aftermath doesn't restrict which candidates qualify.
        const ranking = input.details?.length || /\b(?:cases?|patterns?|scenarios?|candidates?)\b/i.test(words)
            || /\bevidence\b/i.test(words) && /\b(?:rank\w*|order\w*|strongest|shortlist|top)\b/i.test(words);
        const followUp = /\b(?:ask(?:ed)?|wrote|write|prompted)\b[^.!?]*\bagain\b|\bfollow(?:ed)?[ -]?ups?\b|\breword\w*\b/i.test(words);
        const joint = followUp && (input.retryAsked || /\bcomplet(?:e[ds]?|ions?)\b/i.test(words));
        const describe = /\b(?:each|per (?:case|pattern)|whether|what happened (?:next|after\w*)|did I (?:write|ask|follow))\b/i.test(words);
        // In a comparison, "requests with a follow-up" names a group to count, not a filter on the ranked cases.
        const overlap = joint && /\b(?:distinct|unique|overlap\w*|double[- ]?count\w*)\b/i.test(words);
        const selection = overlap ? words.replace(/\b(requests?|interactions?)\s+with\b/gi, "$1") : words;
        const restrict = /\b(?:only (?:those|where|if|when|requests?|interactions?)|limited to|restricted to|where I|in which I|that I|(?:cases?|patterns?|candidates?) I followed up|which (?:failures|requests) did I|with (?:a |my |human )?follow[- ]?ups?)\b/i.test(selection);
        const later = /\b(?:after\w*|later|again|follow[- ]?ups?|repeats?|retr\w+)\b/i.test(words);
        if (ranking && later && /\b(?:(?:un)?resolved?|resolution)\b/i.test(words)) input = { ...input, caseResolutionAsked: true };
        const descriptive = overlap && input.asked?.includes("followUp") && input.asked.includes("retry")
            ? ["requests", "followUp", "retry"] : ["requests"];
        if (ranking && (joint || describe && later) && !restrict && !input.repeatTimes && !input.asked?.some(topic => !descriptive.includes(topic))) {
            const { retryAsked: _retry, ...rest } = input;
            input = { ...rest, caseAftermath: true };
        } else if (followUp) input = { ...input, followUpAsked: true };
    }
    if (name === "wire_eval_patterns" && words && !input.kind) {
        // Outcome words can modify the result on either side, including a coordinated pair sharing one noun.
        const modifiers = [];
        for (const match of words.matchAll(/\b(?:(\w+)\s+(?:and|or)\s+)?(\w+)\s+(?:reads?|results?|responses?|answers?)\b/gi))
            modifiers.push(match[1], match[2]);
        for (const match of words.matchAll(/\b(?:reads?|results?|responses?|answers?)\s+(?:(?:is|are|was|were)\s+)?(\w+)(?:\s+(?:and|or)\s+(\w+))?\b/gi))
            modifiers.push(match[1], match[2]);
        const missing = /\b(?:no|missing|without(?: a)?) (?:recorded )?results?\b/i.test(words) || modifiers.some(word => /^(missing|unrecorded)$/i.test(word));
        const empty = /\bno items\b/i.test(words) || modifiers.some(word => /^empty$/i.test(word)) || (missing && /\bempty(?=\s*(?:[,.;?!]|$|and\b|or\b))/i.test(words));
        const failed = /\bfail(?:ed|ures?|s|ing)?\b/i.test(words);
        if (!/\b(incomplete|partial|problems?|undelivered)\b/i.test(words)) {
            if (failed && !empty && !missing) input = { ...input, kind: "failed" };
            if (!failed && (empty || missing)) input = { ...input, kind: empty && missing ? "empty-or-missing" : empty ? "completed-empty" : "no-result" };
            if (failed && (empty || missing)) input = { ...input, rateClasses: ["failed", ...(empty ? ["completed-empty"] : []), ...(missing ? ["no-result"] : [])] };
        }
    }
    if (name === "wire_eval_patterns" && /\b(?:answers?|responses?|replies)\b/i.test(words ?? "")
        && /\b(?:wrong|incorrect|quality|accuracy|inaccurate)\b/i.test(words)) input = { ...input, qualityAsked: true };
    if (name === "wire_eval_patterns" && input.retryAsked && input.kind === "failed" && !input.followUpAsked && !input.qualityAsked) {
        const detail = /\b(?:which|list|details?|diagnos\w*|why|reasons?|errors?|status(?:es)?|codes?|ids?|messages?|examples?|breakdown|evals?|cases?|(?:by|per) (?:tool|operation|request))\b/i;
        // The short answer is the default. One failed call in scope is said in words (evalSummary checks the count, not the wording),
        // unless rates or a chart were asked for; a list of the calls replaces the summary only when the words ask for records.
        // Asked when each one was tried again, "each" asks for the times, which the short answer lists; it isn't a request for the failure records.
        const summary = !detail.test(words ?? "") && (input.repeatTimes === true || !/\b(?:each|every) (?:failed )?(?:call|failure|request)\b/i.test(words ?? ""));
        // One failed call in scope is said in words, its records included (evalSummary checks the count), unless rates or a chart were asked.
        if (!input.details && !input.authors) input = { ...input, ...(summary && { retrySummary: true }), ...(!MEASURES.test(words ?? "") && { incidentAsked: true }) };
    }
    if (name === "wire_eval_patterns" && input.retryAsked && !input.followUpAsked && !input.qualityAsked && /\b(requests?(?! ids?\b)|interactions?|prompts?)\b/i.test(words ?? "")) {
        // A request can contain failed calls, and calls can be counted within a request. Use the noun
        // being counted, not the mere presence of either unit in a qualifying clause.
        const unit = /\b(?:how many|which|among|of|per|for each)\s+(?:(?:all|the|these|those|my|your|failed|affected|recorded|work iq|tool)\s+)*(requests?|interactions?|prompts?|calls?|operations?)\b/i.exec(words)?.[1];
        if (!/\b(calls?|operations?)\b/i.test(words) || unit && /^(request|interaction|prompt)/i.test(unit))
            input = { ...input, requestRetryAsked: true };
        else if (!unit && input.kind === "failed" && !/\bfailed (?:tool )?calls?\b/i.test(words))
            input = { ...input, clarifyRetryUnit: true };
    }
    if (name === "wire_find_failures" && /\b(report|hand[ -]?off|json)\b/i.test(words ?? "")) input = { ...input, reportAsked: true };
    if (name === "wire_query") {
        const dimension = DIMENSION_WORDS.find(([, pattern]) => pattern.test(words ?? ""))?.[0];
        if (dimension) input = { ...input, dimension, ...(/\bhow many\b|\bnumber of\b/i.test(words ?? "") && { countAsked: true }),
            // Fetching again after a large result (saved to a file) or a trim: the answer is about those repeats.
            ...(dimension === "fetch" && /\b(files?|large|big|trim(s|med|ming)?|compact(ed|ion|ing)?)\b/i.test(words ?? "") && { afterAsked: true }) };
        // A breakdown the question didn't ask for (by tool, model or service) isn't its closing finding.
        if (words && input.groupBy && !SPLIT_WORDS.test(words)) input = { ...input, splitAsked: false };
        if (input.groupBy && SPLIT_WORDS.test(words ?? "") && !/\b(fail\w*|errors?|problems?|diagnos\w*|why)\b/i.test(words)) input = { ...input, breakdownOnly: true };
    }
    // A period the question doesn't name: WIRE may widen a short default window that holds too few matching calls to answer.
    if (["wire_query", "wire_trends", "wire_find_failures"].includes(name) && words && !PERIOD_WORDS.test(words) && !input.from && !input.to && (input.days ?? 7) <= 7) input = { ...input, unnamedPeriod: true };
    // A breakdown by model keeps the question's words, so a model it names leads the answer.
    if (name === "wire_query" && input.groupBy === "model" && words) input = { ...input, modelWords: words };
    if (name === "wire_query") {
        const asked = Object.entries(COPILOT_WORDS).filter(([, pattern]) => pattern.test(words ?? "")).map(([topic]) => topic);
        if (/\bsignals?\b/i.test(words) && /\b(?:keep|kept|retain\w*|retention|coverage|details?)\b/i.test(words))
            input = { ...input, signalCoverageAsked: true };
        const chat = /\b(?:chat|conversation)\b/i;
        const extrema = /\b(?:max(?:imum)?s?|min(?:imum)?s?|largest|smallest|biggest|most text)\b/i;
        const omission = /\b(?:omit\w*|left out|subtract\w*)\b/i;
        const omitted = chat.test(words) && omission.test(words);
        const file = /\b(?:files?|saved results?)\b/i.test(words) || input.asked?.includes("file") && chat.test(words);
        if (file && (omitted || extrema.test(words) || /\b(?:sizes?|bytes?|how large|how big)\b/i.test(words))) {
            if (!asked.includes("file")) asked.push("file");
            // File size, chat residue and coverage are independent. A shared byte unit can qualify both locations.
            const clauses = words.split(/[.?!;]|\b(?:and|versus|vs|compared with)\b/i);
            const coverage = part => /\bsizes?\b/i.test(part) && /\b(?:measur\w*|recorded|known|missing|coverage|unmeasured|every|all|how many (?:saved )?(?:results?|files?)|number of|count of)\b/i.test(part);
            const sizeCoverageAsked = clauses.some(part => coverage(part) && !omission.test(part));
            const amounts = clauses.filter(part => !coverage(part) || extrema.test(part) || /\b(?:bytes?|text|median|average|how large|how big)\b/i.test(part));
            const chatSizeAsked = omitted || amounts.some(part => chat.test(part));
            const fileSizeAsked = omitted || amounts.some(part => /\bfiles?\b|\b(?:original|full|saved result) (?:sizes?|bytes?)\b/i.test(part)
                || /\bsaved results?\b/i.test(part) && (extrema.test(part) || /\b(?:sizes?|how large|how big)\b/i.test(part)))
                || !sizeCoverageAsked && !chatSizeAsked;
            const fileToolsAsked = /\b(?:(?:by|per|each) tool|which tools?)\b/i.test(words)
                || input.groupBy === "tool" && input.asked?.includes("breakdown");
            input = { ...input, sizeCoverageAsked, chatSizeAsked, fileSizeAsked, fileToolsAsked,
                omittedTextAsked: omitted, compareExtrema: fileSizeAsked && chatSizeAsked && extrema.test(words),
                fileLimitOnly: omitted && !/\b(?:context|limits?|thresholds?)\b/i.test(words),
                fileDetailsAsked: fileToolsAsked || input.asked?.includes("breakdown") || /\bexamples?\b/i.test(words) };
        }
        // A yes-or-no question gets its yes or no first, from the same figures.
        // Settings that change rarely (Copilot's limits, version, effort) asked with no period: the last 30 days, not whatever short window
        // was picked, so the answer rests on enough calls; the reading line names the period.
        if (asked.some(topic => ["limits", "version", "effort"].includes(topic)) && !PERIOD_WORDS.test(words ?? "")) {
            const { from: _from, to: _to, ...rest } = input;
            input = { ...rest, days: 30 };
        }
        if (asked.length) input = { ...input, copilotAsked: asked, ...(YES_NO.test(words ?? "") && { copilotYesNo: true }) };
    }
    // Collection status opens with Yes or No only for a question asked as yes or no; otherwise with what WIRE found.
    if (name === "wire_collection_status" && YES_NO.test(words ?? "")) input = { ...input, yesNo: true };
    if (name === "wire_collection_status") {
        const wsl = /\b(?:WSL|Windows Subsystem for Linux)\b/i.test(words);
        const cli = /\b(?:CLIs?|terminals?|command[- ]line)\b/i.test(words);
        const app = /\b(?:Copilot app|desktop app|app (?:chats?|histor(?:y|ies)|sessions?))\b/i.test(words)
            || (cli || wsl) && /\bapp\b/i.test(String(words).replace(/\bWIRE app\b/gi, ""));
        const windows = (!app || cli || wsl) && /\bWindows\b(?! Subsystem for Linux)/i.test(words);
        const bySource = app || cli || wsl || windows || /\b(?:sources?|histories)\b/i.test(words);
        const proof = /^\s*(?:does|do|can|could|is|did|has|have)\b[^.?!]*\b(?:prove|confirm|establish|show|evidence)\b/i.test(words);
        const canRead = /\b(?:can (?:WIRE|it)|is (?:WIRE|it) able to) read\b/i.test(words);
        const read = (!canRead && /\b(?:read|checked|collected|included|scanned|covered|skipped)\b/i.test(words))
            || /\b(?:did|last|latest|saved)\b[^.?!]*\b(?:check|cover|collect|include|scan|skip)\b/i.test(words);
        const availability = canRead || /\b(?:available|unavailable|detect\w*|found|approved|paused|connected|see)\b/i.test(words);
        const sourceGap = bySource && /\b(?:unread\w*|missing chats?|gaps?|partly read|partially read)\b/i.test(words);
        const inventory = /\b(?:today|now|current\w*|listed|list|saved chats?)\b/i.test(words);
        const sourceCounts = bySource && (!sourceGap || /\b(?:listed|saved|current)\s+chats?\b/i.test(words)) && (inventory || !read)
            && /\b(?:chat (?:counts?|totals?)|how many (?:saved )?chats|chats (?:per|by) source)\b/i.test(words);
        const compareChatTotals = inventory && /\bchats?\b/i.test(words) && /\b(?:check(?:ed)?|refresh|eligible)\b/i.test(words)
            && /\b(?:counts?|totals?|numbers?|how many|miss\w*|subtract\w*|eligible)\b/i.test(words)
            && /\b(?:differ\w*|compar\w*|subtract\w*|mismatch\w*)\b/i.test(words);
        const fullReadAsked = /\b(?:(?:fully|completely) read|read (?:in full|completely))\b/i.test(words);
        if (fullReadAsked || compareChatTotals || sourceGap || sourceCounts || /\b(miss\w*|coverage|unread|excluded|gaps?|complet\w*|up to date|fresh\w*|last check)\b/i.test(words ?? "")
            || bySource && (input.asked?.includes("coverage") || read || availability || /\b(read\w*|check\w*|collect\w*|includ\w*|skip\w*)\b/i.test(words))) {
            const origins = [app && "app", (windows || cli && !wsl) && "cli-windows", (wsl || cli && !windows) && "cli-wsl"].filter(Boolean);
            const focus = sourceGap ? { sourceReadAsked: true, sourceGap: true, proofAsked: input.yesNo || /^\s*(?:can|could) (?:I|we)\b/i.test(words) }
                : read ? { sourceReadAsked: true, proofAsked: proof } : (availability || sourceCounts) && { availabilityAsked: true };
            input = { ...input, coverageAsked: true, ...(fullReadAsked && { fullReadAsked }),
                ...(bySource && { bySource: true, origins: origins.length ? origins : Object.keys(SURFACES), ...(sourceCounts && { sourceCounts }), ...focus }),
                ...(compareChatTotals && { compareChatTotals, proofAsked: /(?:^|[.?!]\s+)(?:can|could|does|do|is|are|would)\b[^.?!]*\b(?:miss\w*|subtract\w*)\b/i.test(words) }),
                ...(/\bexclu\w*\b/i.test(words) && { exclusionsAsked: true }) };
        }
    }
    if (name === "wire_collection_status" && /\b(set ?up|install)\b/i.test(words ?? "")) input = { ...input, setupAsked: true };
    // A question about the Work IQ plugin itself (its version, address or server): a request read adds what WIRE's collection checks
    // recorded for that request's source at its time.
    if (["wire_get_interaction", "wire_collection_status"].includes(name) && WORKIQ_SETUP.test(words ?? "")) input = { ...input, workIqAsked: true, ...(/\bsdks?\b/i.test(words) && { sdkAsked: true }) };
    if (["wire_get_interaction", "wire_collection_status"].includes(name) && /\b(?:calls?|requests?|interactions?)\b/i.test(words)
        && /\b(?:since|now|today|current\w*|(?:last|latest) check)\b/i.test(words) && /\b(?:since|chang\w*|differ\w*|same|compare\w*)\b/i.test(words)
        && !/\b(?:sources|histories|per source|each source|every source|by source|across|breakdown)\b/i.test(words))
        input = { ...input, compareRequestSettings: true };
    if (input.sdkAsked && /\bplugins?\b/i.test(words ?? "")) input = { ...input, pluginAndSdk: true };
    if (name === "wire_collection_status" && input.workIqAsked && /\bversions?\b/i.test(words) && !/\b(servers?|mcp|addresses|address|urls?|endpoints?|settings?|configuration|sdks?)\b/i.test(words))
        input = { ...input, versionOnly: true };
    // Request or session IDs asked for: a request read adds the IDs Copilot shows for it, read for that one interaction only.
    if (name === "wire_get_interaction" && /\b(request|chat|session|correlation|trac(e|ing)|call|error)[ -]?ids?\b|\bidentifiers?\b/i.test(words ?? "")) {
        input = { ...input, idsAsked: true };
        if (/\b(?:who (?:sent|wrote|asked)|sender|author)\b/i.test(words)) input.requestContextAsked = true;
    }
    // An experiment asked about: a request read adds Copilot's per-call experiment signal, in WIRE's words.
    if (name === "wire_get_interaction" && COPILOT_WORDS.experiment.test(words ?? "")) input = { ...input, experimentAsked: true };
    // Effort asked about: a request read adds the effort Copilot recorded on each model request, beside the chat's starting effort.
    if (name === "wire_get_interaction" && COPILOT_WORDS.effort.test(words ?? "")) input = { ...input, effortAsked: true };
    if (name === "wire_get_interaction" && /\btokens\b|\btoken (?:use|usage|counts?|split|breakdown)\b|\b(?:input added|added input|how much did copilot write)\b/i.test(words ?? "")
        && !/\b(?:access|authentication|refresh|bearer) tokens?\b/i.test(words)) input = { ...input, tokensAsked: true };
    // How the request ended, or how long it took: its closing sentence is that line, never the request's share of calls that completed.
    if (name === "wire_get_interaction" && /\bend(ed|ing|s)?\b|\bstopp?(ed)?\b|\bcancell?ed\b|\binterrupted\b|\bfinish(ed)?\b/i.test(words ?? "")) input = { ...input, endingAsked: true };
    if (name === "wire_get_interaction") {
        const timeWords = (words ?? "").replace(/\bhow long (?:is|was) (?:the |this |my |that )?(?:prompt|message)\b(?![- ]to\b)/ig, "");
        const timing = TIMING_WORDS.test(timeWords)
            || /\b(?:elapsed|end[- ]to[- ]end|time from|wait(?:ed|ing)? time)\b/i.test(words ?? "");
        if (timing) input = { ...input, timingAsked: true };
        const callTime = /\b(?:calls?|tool|api|entr(?:y|ies)|operations?)\b/i.test(words ?? "");
        const replyTime = /\b(?:final (?:answer|reply|response)|end[- ]to[- ]end|prompt to|wait(?:ed|ing)? for (?:a |the )?(?:answer|reply|response))\b/i.test(words ?? "");
        if (timing && (replyTime || !callTime && /\b(?:prompt|request|interaction|card|reply|answer|response)\b/i.test(words))) input = { ...input, elapsedAsked: true };
        if (/\b(?:bytes?|returned text|text size|file size|original size|how (?:much text|large|big))\b/i.test(words ?? "")) input = { ...input, textSizeAsked: true };
        if (/\b(?:returned|reported|api) (?:api )?(?:entr(?:y|ies)|results?)\b|\b(?:each|every|individual) (?:returned )?(?:entr(?:y|ies)|result)\b/i.test(words ?? "")) input = { ...input, entriesAsked: true };
        if (timeWords !== (words ?? "") || /\b(?:project|archived|deleted chat|chat (?:state|status)|characters?|prompt (?:size|length|state|time|timestamp|link|association)|card time|request link)\b|\b(?:when|how (?:big|large)|what time)\b[^.?]*\b(?:prompt|message)\b|\b(?:prompt|message)\b[^.?]*\b(?:sent|linked|recorded at|bytes|truncated)\b/i.test(words ?? "")) input = { ...input, requestContextAsked: true };
        if (/\b(?:targets?|requested (?:sources?|services?|paths?|operations?)|search scope|result (?:content|description|coverage)|status conflict|conflicting (?:reported )?statuses|directly observed)\b|\b(?:sources?|apps?|services?)\b[^.?]*\b(?:search|requested)\b|\b(?:entries|results?)\b[^.?]*\b(?:retained|supplied|available|excluded|kept)\b/i.test(words ?? "")) input = { ...input, resultMetadataAsked: true };
        if (/\b(?:completion (?:evidence|event|time)|execution (?:outcome|success)|reported outcome)\b|\b(?:calls?|tools?)\b[^.?]*\b(?:end|ended|finish|finished|completion)\b|\b(?:when|what time)\b[^.?]*\b(?:calls?|tools?)\b[^.?]*\bcompleted?\b/i.test(words ?? "")) input = { ...input, completionAsked: true };
        if (/\b(?:saved|retained|available|recorded at|when|what time)\b[^.?]*\b(?:reply|answer|response)\b|\b(?:reply|answer|response)\b[^.?]*\b(?:saved|retained|available|timestamp|recorded at)\b/i.test(words ?? "")) input = { ...input, replyAvailabilityAsked: true };
        if (/\b(?:model|effort)s?\b/i.test(words ?? "") && /\b(?:calls?|linked|each|counts?|how many|breakdown)\b/i.test(words)) input = { ...input, modelDetailsAsked: true };
        if (/\b(?:(?:gross|total|full) input|cache(?:d| reads?| writes?)?|model (?:steps?|receipts?|charges?)|tool (?:operation )?tokens?|shared charge|tool[- ]reported (?:token|input|output))\b/i.test(words ?? "")
            || input.tokensAsked && /\b(?:per|each|individual) (?:model|tool|call|operation)\b/i.test(words)) input = { ...input, usageDetailsAsked: true };
    }
    if (name === "wire_get_interaction" && /\b(skills?|chat errors?|model switch\w*|history trims?|sub-?agents?)\b/i.test(words ?? "")) input = { ...input, runAsked: true };
    if (name === "wire_get_interaction" && /\bchat (?:itself )?(?:(?:hit|have|record|show) (?:any )?)?(?:copilot )?errors?\b/i.test(words ?? "")) input = { ...input, chatErrorsAsked: true };
    if (name === "wire_get_interaction" && /\b(fail\w*|errors?)\b/i.test(words ?? "")) input = { ...input, failureMentioned: true };
    if (name === "wire_get_interaction" && !WORKIQ_SETUP.test(words ?? "")) {
        const settings = /\b(settings?|configuration)\b/i.test(words ?? "");
        const clock = /\bclocks?\b/i.test(words ?? "");
        if (settings || clock) input = { ...input, unkeptAsked: true, ...(clock && { unkeptClock: settings ? "also" : "only" }) };
    }
    // Why a request failed, whether a call was the next page or the same data again, or the model's reasoning: each closes on its own
    // lines, never the request's share of calls that completed.
    if (name === "wire_get_interaction" && /\bwhy\b[^.?]*\bfail(s|ed|ing|ure)?\b|\bwhat went wrong\b/i.test(words ?? "")) input = { ...input, failureAsked: true };
    if (name === "wire_get_interaction" && /\bcopilot\b/i.test(words ?? "") && /\b(fail\w*|errors?)\b/i.test(words)
        && /\b(record\w*|type|step|phase|stage)\b/i.test(words) && !/\bchat\b/i.test(words)) input = { ...input, copilotFailureAsked: true };
    if (name === "wire_get_interaction" && DIMENSION_WORDS[0][1].test(words ?? "")) input = { ...input, pageAsked: true,
        pageMarkerAsked: /\b(marker|continuation|next link)\b|\bresult\b[^.?]*\b(point|link|indicate|offer)\w*\b/i.test(words) };
    if (name === "wire_get_interaction" && /\breasoning\b|\bthought process\b|\bthinking\b|\bwhy did copilot (decide|choose|chose|call|use|pick)\b|\bdecid(e|ed) to\b/i.test(words ?? "")) input = { ...input, reasoningAsked: true };
    // Tokens asked about by where they went (input, output, cache) are charted that way; otherwise tokens per day.
    if (name === "wire_trends" && /\b(input|output|cached?)\b/i.test(words ?? "")) input = { ...input, tokenSplit: true };
    // How something changed over time: the answer closes on its first and last period, not the whole period's rate.
    if (name === "wire_trends" && /\bchang(e|ed|es|ing)\b|\btrend(s|ed|ing)?\b|\bimprov(e|ed|ing)\b|\bget(ting)? (better|worse)\b|\bgot (better|worse)\b/i.test(words ?? "")) input = { ...input, changeAsked: true };
    // A cost or price question: WIRE keeps tokens, not prices, so its answer opens by saying so before the tokens.
    if (name === "wire_trends" && COST_WORDS.test(words ?? "")) input = { ...input, costAsked: true };
    // Tokens per model, author or tool only when the question asks for a split; otherwise the period's total answers it.
    if (name === "wire_trends" && input.usageBy && words && !SPLIT_WORDS.test(words)) {
        const { usageBy: _usageBy, ...rest } = input;
        input = rest;
    }
    // Calls per period asked for (not how they went): charted as each period's calls.
    if (["wire_trends", "wire_query"].includes(name) && CALL_COUNTS.test(words ?? "") && /\b(per|each|by|every)\s+(day|week)\b|\b(daily|weekly|week by week|day by day)\b/i.test(words ?? "")
        && !/\b(success|succeed\w*|rates?|fail\w*|errors?|problems?|went|go)\b/i.test(words ?? "")) input = { ...input, countsAsked: true };
    // Failures over time asked for (not successes): a trend by result is read and charted as each period's failure rate.
    // Asked how many (a count, not a rate): each period's calls by result, counted, with the failed ones named.
    if (name === "wire_trends" && /\bfail(s|ed|ing|ures?)?\b|\berrors?\b/i.test(words ?? "") && !/\b(success\w*|succeed\w*)\b/i.test(words ?? "")) input = { ...input, failedAsked: true, ...(/\bhow many\b|\bnumber of\b|\bcount(s|ed)?\b/i.test(words ?? "") && { countsAsked: true }) };
    if (name === "wire_trends" && (!input.splitBy || input.splitBy === "outcome") && (!input.bucket || input.bucket === "day")
        && /\b(?:busiest|most (?:work iq |tool )?calls|highest (?:call count|volume))\b/i.test(words)
        && /\b(?:least successful|(?:lowest|worst) success rates?)\b/i.test(words)) {
        // The first measure requested for the chart is independent of the comparison that follows.
        const daily = /\b(?:daily|(?:by|per|each|every) day|day by day)\b/i;
        const chart = /\b(?:chart|plot|graph)\b/i.exec(words);
        const target = chart && words.slice(chart.index + chart[0].length);
        const series = target && daily.test(target) ? target : words;
        const count = series.search(CALL_COUNTS), rate = series.search(/\b(?:rates?|success\w*|succeed\w*)\b/i);
        const dailyCounts = count >= 0 && (rate < 0 || count < rate);
        input = { ...input, compareVolumeSuccess: true, ...(daily.test(series) && { countsAsked: dailyCounts }) };
    }
    if (name === "wire_trends" && input.splitBy && input.splitBy !== "outcome" && (words || input.splitMeasure)) {
        const rate = /\b(rates?|percent(?:age)?s?|how often|proportion|share)\b/i.test(words ?? "");
        const failures = input.failedAsked || /\bproblems?\b/i.test(words ?? "");
        const volume = /\b(activity|traffic|volume|calls|counts?)\b/i.test(words ?? "");
        const measure = failures ? (rate ? "failureRate" : "failures")
            : rate && /\b(success\w*|succeed\w*)\b/i.test(words) ? "successRate" : input.splitMeasure ?? (volume && !rate ? "calls" : null);
        input = { ...input, splitMeasure: measure, countsAsked: measure === "calls", failedAsked: measure === "failures" || measure === "failureRate" };
    }
    // "Errors" or "problems" read as failed calls: the other reading, interactions with a problem, is named in the answer.
    if (name === "wire_find_failures" && /\b(errors?|problems?|issues?)\b/i.test(words ?? "")) input = { ...input, errorsAsked: true };
    // Whether a failures question is about one failure (a singular request or call) or the period's failures (a count, a plural list or
    // a report): its closing sentence is that failure's recorded error, or the period's failure rate. A question about
    // something a failure read doesn't hold (a setting, the clock) gets neither.
    if (name === "wire_find_failures" && words) {
        const unkept = /\bsettings?\b|\bconfigur\w*|\bconfig\b|\bclocks?\b/i.test(words);
        const period = /\bhow many\b|\b(calls|requests|failures|errors|problems|issues)\b|\breports?\b|\blist\b|\bany\b/i.test(words);
        const one = /\b(my|the|that|this|a|one)\s+(work ?iq\s+|[\w-]+\s+)?(request|call|prompt|failure|error)\b(?!s)|\bthe (first|second|last|latest) one\b|\bdid it fail\b/i.test(words);
        if (unkept) input = { ...input, unkeptAsked: true };
        else if (period || one) input = { ...input, failureScope: period ? "period" : "one" };
    }
    // The overview ranks reasons across all failures. The evidence still spans every page.
    if (name === "wire_find_failures" && /\bmain (reasons?|causes?|types?|kinds?)\b|\bwhere\b[^.?!]*\bmost\b|\bmost (common|frequent)\b|\btop (reasons?|causes?|errors?)\b|\bfailure (types?|kinds?|reasons?)\b|\b(types?|kinds?) of (failures?|errors?)\b|\bwhy (do |did |are |were |have )?(my )?(work ?iq )?(tool )?(calls? )?(been |keep |repeatedly |often )?fail/i.test(words ?? "")
        && !/\b(every|each)\b|\ball (of )?(the |my )?(failures?|errors?|groups?|calls?|them)\b|\b(full|whole|complete) (list|detail)\b|\bin full\b|\blist (them|all)\b/i.test(words ?? "")) input = { ...input, overviewAsked: true };
    // How many calls failed (a share, rate or number of failures): the answer opens with the failed share, not only the success rate.
    if (name === "wire_query" && /\bfail(s|ed|ing|ures?)?\b/i.test(words ?? "") && /\b(share|percent(age)?|rate|proportion|fraction|how (many|much|often))\b/i.test(words ?? "")) input = { ...input, failedAsked: true };
    // A specific recorded value asked for (a request ID, a code or status, the time a call failed): the answer opens with it.
    if ((name === "wire_find_failures" || name === "wire_get_interaction" && input.failureMentioned && !input.requestContextAsked && !input.chatErrorsAsked)
        && /\b(?:timestamps?|what time|exact time|when exactly|(?:failure|error) time|time of (?:the )?(?:failure|error))\b/i.test(words ?? ""))
        input = { ...input, failureClock: true };
    const values = name === "wire_find_failures" ? [/\brequest[ -]ids?\b|\bcorrelation ids?\b/i.test(words ?? "") && "requestId",
        /\b(error|status|http|response) codes?\b|\bhttp status\b|\b(what|which) (error )?codes?\b/i.test(words ?? "") && "code",
        input.failureClock && "time"].filter(Boolean) : [];
    if (values.length) input = { ...input, valueAsked: values };
    if (values.length === 1 && values[0] === "requestId" && /\bsupport\b/i.test(words) && !/\b(all|each|every)\b/i.test(words)) input = { ...input, supportId: true };
    if ((name === "wire_compare_periods" || name === "wire_compare") && /\breliab(?:le|ility)\b|\bsuccess(?:ful)?\s+rates?\b|\bhow often\b.*\bsucceed\w*/i.test(words ?? ""))
        input = { ...input, successRateAsked: true };
    // A comparison of this week (so far) with last week: its later side is relative to now, whatever its baseline is called.
    if (name === "wire_compare_periods") {
        if (/\b(?:failures?|failed|fail|fails)\b/i.test(words) && /\b(?:rates?|share|percent(?:age)?|proportion|fraction|how often|more often|less often)\b/i.test(words)
            && !/\b(?:success(?:ful)?|succeed\w*)\b/i.test(words)) input = { ...input, failureRateAsked: true };
        return /\b(this|so far this) week\b|\bso far\b/i.test(words ?? "") ? { ...input, relative: true } : input;
    }
    if (!WEEK_TOOLS.has(name)) return input;
    const relative = RELATIVE.test(words ?? "") && !/\blast (week|month)\b/i.test(words ?? "") ? { relative: true } : {};
    if (!/\b(this|so far this) week\b/i.test(words ?? "") || /\blast week\b/i.test(words ?? "")) return { ...input, ...relative };
    const { days, from, to, ...rest } = input;
    if (from || to || (days !== undefined && days !== 7)) return { ...input, ...relative };
    return { ...rest, ...evidence.thisWeek(), ...relative };
}

// A success rate over time is WIRE's calls by result per day (or week), whatever measure the model picked for it: the problems
// measure counts interactions with a problem, which isn't the rate asked for.
const OVER_TIME = /\b(by|per|each|every)\s+(day|week|month)\b|\b(daily|weekly|monthly|over time|trend|day by day|week by week|month by month)\b/i;
// "How did my calls (to a service) go" over a period asks how they went, not how they changed: WIRE's Analyze answers it with each
// tool's share, success rate and the failures behind it. A trend of calls by result for those words goes there instead.
export function outcomesNotTrend(name, input, words) {
    if (name !== "wire_trends" || input.splitBy !== "outcome" || OVER_TIME.test(words ?? "") || /\b(chang|trend|improv|wors|better|over the (days|weeks))/i.test(words ?? "")) return input;
    return /\bhow (did|do|does|are|is|were)\b.*\b(go|going|doing|work|working)\b/i.test(words ?? "") ? { ...input, outcomesAsked: true } : input;
}
export function successOverTime(name, input, words) {
    if (name !== "wire_trends" || input.splitBy || !/\bsuccess(ful)?\s+rates?\b|\bsucceed(ed)?\b/i.test(words ?? "") || !OVER_TIME.test(words ?? "")) return input;
    if ((input.measures ?? []).some(measure => !["problems", "rhythm"].includes(measure))) return input;
    const { measures, bucket: _bucket, ...rest } = input;
    // The bucket the words name, if any; otherwise the period's length picks it.
    const said = unit => new RegExp(`\\b(${unit}|${unit === "day" ? "daily" : `${unit}ly`})\\b`, "i").test(words);
    const named = said("day") ? "day" : said("week") ? "week" : said("month") ? "month" : null;
    return { ...rest, splitBy: "outcome", ...(named && { bucket: named }) };
}

export function evidenceUrl(origin, scenario) {
    const view = views.request(scenario?.interactionBookmark);
    return view ? `${origin}${view}` : null;
}
// A record reference names an interaction by today's link or an earlier form WIRE still recognizes (one made before a sign-in).
const namesRecord = (item, record) => Boolean(record) && (item.interactionBookmark === record || (Array.isArray(item.earlierBookmarks) && item.earlierBookmarks.includes(record)));

function index(scenarios) {
    const byId = new Map(), calls = new Map();
    for (const scenario of scenarios ?? []) {
        byId.set(scenario.scenarioId, scenario);
        for (const call of scenario.toolCalls ?? []) if (call.toolCallId) {
            const key = `${scenario.scenarioId}\n${call.toolCallId}`;
            if (!calls.has(key)) calls.set(key, call);
            else if (JSON.stringify(calls.get(key)) !== JSON.stringify(call)) calls.set(key, null);
        }
    }
    return { byId, calls };
}

// What WIRE recorded about a failed call. WIRE's failureReading names the service's own codes (Copilot's generic
// "failure" marker is not one) and says it in plain words; an older WIRE without it falls back to the diagnostic code.
export function failureDetail(call, row = {}) {
    const reading = row.failureReading, failure = call?.failureEvidence;
    if (!reading && !failure) return null;
    const diagnostic = failure?.diagnostic, words = keptWords(call);
    const codes = reading ? [...(reading.codes ?? [])]
        : [...new Set([failure?.code, diagnostic?.code].filter(code => code && code !== "failure"))];
    return {
        codes,
        ...(reading?.summary && { summary: summaryOf(reading.summary, [{ failure: entryErrors(call) }]) }),
        ...(reading?.mcpError && { mcpError: reading.mcpError }),
        ...(reading?.requestId && { requestId: reading.requestId }),
        // HTTP statuses the call's returned entries recorded (a batched or wrapped call can complete while an entry returns 403).
        ...(reading?.returned?.some(entry => Number.isInteger(entry?.status)) && { returnedStatuses: [...new Set(reading.returned.map(entry => entry.status).filter(Number.isInteger))] }),
        signal: reading ? reading.signalText ?? null : failure?.messageSignal ?? null,
        message: reading ? reading.message ?? null : diagnostic && SHOWN_MESSAGE.has(diagnostic.status) ? diagnostic.message : null,
        messageStatus: reading?.messageStatus ?? diagnostic?.status ?? failure?.messageStatus ?? null,
        ...entryErrors(call), ...entriesInOrder(call), ...(words.length && { [WORDS]: words }),
        ...(reading && { codeRecorded: reading.codeRecorded === true }),
    };
}

// WIRE's service category for a call (the ID its filters take) and how WIRE explains it to the user. A WIRE host
// that doesn't serve readings yet falls back to the raw category ID.
const serviceOf = row => row.serviceReading?.category ?? row.workload ?? null;
function serviceReadingOf(reading) {
    if (!reading?.label) return null;
    return { label: reading.label, ...(reading.description && { description: reading.description }), ...(reading.nextStep && { nextStep: reading.nextStep }),
        ...(reading.services?.length && { services: reading.services }), ...(reading.reason && { reason: reading.reason }) };
}
// One ordinary service, known from the call's own recorded target. Its description lists every kind of item the service has, not the one
// this call was for, so a call goes without it; groups, and every reading that explains something about the call, keep theirs.
const ORDINARY = new Set(["Mail", "Calendar", "Files", "Teams", "People", "Tasks", "Notes", "Directory"]);
function callReadingOf({ serviceReading: reading, serviceAssociation: from }) {
    const told = serviceReadingOf(reading);
    if (!told || !ORDINARY.has(reading.category) || reading.reason || reading.services?.length !== 1 || reading.services[0] !== reading.category
        || from && !(from.layer === "tool" && from.status === "identified" && from.basis === "recorded-target" && !from.gaps?.length)) return told;
    const { description: _description, ...rest } = told;
    return rest;
}
// A group keyed by a service category shows WIRE's label and keeps the category ID for filters.
function namedService(group, readings) {
    const reading = readings?.[group.label];
    return reading?.label ? { ...group, label: reading.label, category: group.label, ...(reading.description && { description: reading.description }),
        ...(reading.nextStep && { nextStep: reading.nextStep }) } : group;
}

// The standalone plugin uses the same qualified catalog mapping as web/request-timing.mjs.
// The unqualified timing on a scenario and the times of its calls cannot establish this interval.
function finalResponseTiming(assessment, id) {
    const unavailable = { status: "unavailable", durationMs: null }, error = { status: "error", durationMs: null };
    if (!Array.isArray(assessment?.catalog)) return unavailable;
    const rows = assessment.catalog.filter(row => row.scenarioId === id);
    if (rows.length > 1) return error;
    const [row] = rows, timing = row?.responseTiming;
    if (row?.status !== "retained" || timing === undefined) return unavailable;
    if (timing?.schemaVersion !== 1 || !Number.isSafeInteger(timing.sourceRevision) || timing.sourceRevision < 0
        || timing.sourceRevision !== assessment.basis?.sourceRevision || !row.interactionRef || timing.interactionRef !== row.interactionRef
        || row.interactionRefs?.length !== 1 || row.interactionRefs[0] !== row.interactionRef
        || timing.boundary !== "recorded-request-to-final-answer") return error;
    if (timing.status === "unavailable" && timing.durationMs === null) return unavailable;
    return timing.status === "measured" && Number.isFinite(timing.durationMs) && timing.durationMs >= 0
        ? { status: "measured", durationMs: timing.durationMs } : error;
}

// Only typed, screened fields from this entry. Never forward an error object, tracing ID or returned body.
function returnedError(entry) {
    const code = value => Number.isSafeInteger(value) || typeof value === "string" && value !== "failure" && /^[A-Za-z][A-Za-z0-9_.-]{0,99}$/.test(value);
    const fields = item => ({
        ...(code(item.code) && { code: item.code }),
        ...(Number.isInteger(item.statusCode) && item.statusCode >= 100 && item.statusCode <= 599 && { httpStatus: item.statusCode }),
        ...(typeof item.message === "string" && item.message && { message: item.message }),
    });
    const result = code(entry.errorCode) ? { errorCode: entry.errorCode } : {};
    const diagnostic = entry.errorDiagnostic;
    if (diagnostic?.version !== 1) return result;
    const { status, details } = diagnostic;
    if (SHOWN_MESSAGE.has(status) || ["unsupported-format", "size-excluded"].includes(status) && (diagnostic.message || details?.some(detail => detail.message))) result.diagnostic = { status, ...fields(diagnostic),
        ...(Array.isArray(details) && details.length && { details: details.map(fields) }) };
    else if (["not-supplied", "unsupported-format", "size-excluded", "sensitive-excluded"].includes(status)) result.diagnostic = { status };
    return result;
}

// Never turn a minute-only label or a local clock without a zone into a precise event.
const eventTime = value => typeof value === "string" && /T\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(value) ? Date.parse(value) : NaN;

// WIRE keys each returned row by parent and filtered metadata offset, not by the optional, reusable source index.
// Only read duration and path provenance from retained metadata. The path itself must be WIRE's normalized template.
function interactionResults(scenario, activity, topics, promptVisible, local) {
    const byParent = Array.isArray(activity?.["reported-api"]) ? Map.groupBy(activity["reported-api"]
        .filter(entry => entry.scenarioId === scenario.scenarioId), entry => entry.parentCallId) : null;
    const callKey = call => call.toolCallId ? `call:${JSON.stringify([scenario.sourceSessionId, call.toolCallId])}`
        : call.startEventId && `event:${JSON.stringify([scenario.sourceSessionId, call.startEventId])}`;
    const retained = Map.groupBy(scenario.toolCalls ?? [], callKey);
    return row => {
        const sources = retained.get(row.toolCallId ? callKey(row) : row.id);
        const source = sources?.length && (!row.sourceSessionId || row.sourceSessionId === scenario.sourceSessionId)
            && sources.every(item => item === sources[0] || JSON.stringify(item) === JSON.stringify(sources[0])) ? sources[0] : null;
        const bytes = source?.returnedTextBytes;
        const returnedTextBytes = Number.isSafeInteger(bytes) && bytes >= 0 ? bytes : null;
        const details = { returnedTextBytes };
        if ((topics.failureOffsetAsked || topics.failureBoundaries) && row.outcome === "failure") {
            const prompt = scenario.userPrompt, link = source?.promptLink;
            // A nearby message or the card's fallback clock doesn't establish when this call's request started.
            const linked = promptVisible && prompt?.sourceEventId && !prompt.capture?.conflict && prompt.capture?.reason !== "ambiguous-link"
                && link?.version === 1 && link.promptEventId === prompt.sourceEventId && typeof link.requestEventId === "string" && link.requestEventId.trim()
                && !source.delegation && source.agentMarkerEvidence !== "conflict" && row.toolCallId && source.startedAt === row.startedAt;
            const at = linked ? eventTime(prompt.sourceTimestamp) : NaN;
            const start = eventTime(row.startedAt), end = eventTime(source?.completedAt);
            details.promptOffsets = start >= at ? { prompt: local(prompt.sourceTimestamp), startMs: start - at, endMs: end >= start ? end - at : null } : null;
            if (!Number.isFinite(start)) details.started = null;
            if (!Number.isFinite(end) || end < start) { details.completedAt = null; details.ended = null; }
        }
        if (topics.completionAsked) details.completion = source ? {
            completedAt: Number.isFinite(Date.parse(source.completedAt)) ? source.completedAt : null,
            eventRecorded: Boolean(source.completionEventId),
            reportedOutcome: ["succeeded", "failed", "partial", "unknown"].includes(source.reportedOutcome) ? source.reportedOutcome : null,
            executionSucceeded: typeof source.toolSucceeded === "boolean" ? source.toolSucceeded : null,
        } : null;
        if (topics.resultMetadataAsked || topics.entriesAsked) details.resultMetadata = resultMetadata(row, source);
        if (topics.usageDetailsAsked) {
            const charge = source?.requestingModelCharge, amounts = source?.toolTokenConflict ? null : source?.toolTokens;
            details.toolTokenConflict = source?.toolTokenConflict === true;
            details.toolTokens = amounts ? { input: amounts.input, output: amounts.output, total: amounts.total } : null;
            details.requestingModelCharge = charge ? { total: charge.total, linkedCalls: charge.linkedCalls } : null;
        }
        if (!source || !byParent || !row.id) return { ...details, returnedEntries: null };
        const rows = byParent.get(row.id) ?? [];
        const entries = new Map(rows.map(entry => [entry.id, entry]));
        const metadata = (source.apiResults ?? []).filter(entry => entry && typeof entry === "object"
            && (Number.isSafeInteger(entry.index) || Object.hasOwn(entry, "statusCode") || Object.hasOwn(entry, "status") || Object.hasOwn(entry, "errorCode")));
        const returnedEntries = metadata.map((entry, offset) => {
            const result = entries.get(`result:${JSON.stringify([row.id, offset])}`);
            if (!result || result.toolCallId !== row.toolCallId || result.sourceSessionId !== row.sourceSessionId) return null;
            const services = result.serviceAssociation?.layer === "reported-api" ? result.serviceAssociation.services : null;
            const operation = result.endpoint?.path?.startsWith("/") ? result.endpoint.path : null;
            return { service: services?.join(", ") || null, operation,
                ...(operation && entry.path == null && entry.requestedApiPath == null && { operationSource: "single call target" }),
                outcome: result.outcome, httpStatus: result.status ?? null, ...returnedError(entry),
                durationMs: Number.isFinite(entry.durationMs) && entry.durationMs >= 0 ? entry.durationMs : null };
        });
        return { ...details, returnedEntries: rows.length === returnedEntries.length && returnedEntries.every(Boolean) ? returnedEntries : null };
    };
}

function resultMetadata(row, source) {
    const evidence = source?.resultEvidence?.version === 1 ? source.resultEvidence : null;
    const conflict = evidence?.statusConflict;
    const scope = source?.tool === "workiq-retrieve" && source.requestedSearchScope;
    const association = row.serviceAssociation?.layer === "tool" ? row.serviceAssociation : null;
    return {
        requestedTargets: row.targets?.map(target => target.path?.startsWith("/") ? target.path : null) ?? null,
        requestedServices: association?.basis === "recorded-target" ? association.services : null,
        attribution: association?.status ?? null,
        ...(association?.gaps?.length && { limits: association.gaps.map(gap => gap.description) }),
        directlyObserved: typeof source?.observedGraphHttp === "boolean" ? source.observedGraphHttp : null,
        ...(scope && { requestedSearchScope: { label: scope.label, description: scope.description } }),
        supplied: evidence?.resultCount ?? null, retained: source?.apiResults?.length ?? null,
        contentStatus: evidence?.contentStatus ?? null, sourceDescriptionStatus: evidence?.description?.status ?? null,
        applicationError: evidence?.applicationError ?? null, reportedStatus: evidence?.statusCode ?? null,
        ...(conflict && { statusConflict: { structured: conflict.structured, text: conflict.text } }),
    };
}

// One tool call as WIRE counted it, joined to the failure evidence WIRE recorded for it.
// WIRE's class for a failed call, kept off the result (JSON leaves symbols out): a call it couldn't classify has no title to tell it by.
const KIND = Symbol("failure kind");
// That call is known by everything recorded about its error but the request ID, so calls grouped together always share WIRE's own
// recurrence count, whatever part of that evidence it reads.
const kindOfCall = (row, call) => row.failureKind !== "unknown" ? row.failureKind : JSON.stringify(["unknown", call?.failureEvidence, call?.resultEvidence?.statusCode,
    call?.resultEvidence?.diagnostic, (call?.apiResults ?? []).map(({ statusCode, errorCode, errorDiagnostic }) => [statusCode, errorCode, errorDiagnostic])],
    (key, value) => key === "requestId" ? undefined : value);
// A call that asked for several targets has no single operation. Its paths are named as WIRE's card names them, each once with its count.
function requestedPaths(targets) {
    if (!(targets?.length > 1)) return null;
    const paths = new Map(), n = (count, word) => `${count} ${word}${count === 1 ? "" : "s"}`;
    for (const { path } of targets) if (path?.startsWith("/")) paths.set(path, (paths.get(path) ?? 0) + 1);
    if (!paths.size) return `none of its ${targets.length} targets has a usable path`;
    // At most five, and only whole paths: one too long to send is counted with the rest, never cut into another path.
    const all = [...paths], shown = all.map(([path, count]) => count > 1 ? `${path}, ${count} times` : path)
        .filter((text, at, list) => at < 5 && list.slice(0, at + 1).join("; ").length <= 1000);
    const rest = all.slice(shown.length), sum = list => list.reduce((total, [, count]) => total + count, 0), unusable = targets.length - sum(all);
    return [...shown, rest.length && `${n(rest.length, shown.length ? "more path" : "path")} (${n(sum(rest), "target")})${shown.length ? "" : " too long to list"}`, unusable && `${n(unusable, "target")} with no usable path`].filter(Boolean).join("; ");
}

// Older hosts don't qualify the failed call's end. Check its written date
// before applying the offset: Date.parse alone turns Feb 29 into March 1.
function comparisonEnd(value) {
    if (!Number.isFinite(eventTime(value)) || !/^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):\d\d:\d\d(?:\.\d{1,9})?(?:Z|[+-]\d\d:\d\d)$/.test(value)) return null;
    const day = value.slice(0, 10);
    return day >= "0001-01-01" && day <= "9998-12-31" && shiftDay(day, 0) === day ? value : null;
}

// `started` is the call's start in WIRE's time zone, so answers use the same clock as the card.
function projectCall(row, evidence, origin, local = () => null, names = {}, repeatTimes = false, comparison) {
    const scenario = evidence.byId.get(row.scenarioId);
    const call = row.toolCallId && (!row.sourceSessionId || !scenario?.sourceSessionId || row.sourceSessionId === scenario.sourceSessionId)
        ? evidence.calls.get(`${row.scenarioId}\n${row.toolCallId}`) : null;
    // A repeat's end must come from the same recorded call, never start plus duration.
    const recordedEnd = repeatTimes || comparison
        ? call && (!call.tool || call.tool === row.tool) && (!call.startedAt || eventTime(call.startedAt) === eventTime(row.startedAt))
            && (!row.startedAt || eventTime(call.completedAt) >= eventTime(row.startedAt))
        : row.outcome === "failure";
    const completedAt = comparison ? comparisonEnd(call?.completedAt) : call?.completedAt;
    const match = comparison?.(row);
    const ended = recordedEnd && (!match || eventTime(match.end) === eventTime(completedAt)) && local(completedAt);
    const result = call?.resultEvidence;
    return {
        interactionId: row.scenarioId,
        toolCallId: row.toolCallId ?? null,
        startedAt: row.startedAt ?? null,
        started: local(row.startedAt),
        ...(ended && { completedAt, ended }),
        durationMs: row.durationMs ?? null,
        ...(Number.isFinite(row.durationMs) && { duration: readableDuration(row.durationMs) }),
        tool: row.tool ?? null,
        operation: row.endpoint?.path ?? null,
        ...(row.targets?.length > 1 && { requestedPaths: requestedPaths(row.targets) }),
        method: row.endpoint?.method ?? null,
        queryFields: row.endpoint?.queryShape ?? [],
        service: serviceOf(row),
        ...(row.serviceReading?.label && { serviceReading: callReadingOf(row) }),
        source: scenario && Object.hasOwn(scenario, "chatOrigin") ? chatOrigin(scenario) : row.sourceOrigin ?? row.sourceId ?? null,
        outcome: row.outcome ?? null,
        httpStatus: row.failureReading?.status ?? row.status ?? result?.statusCode ?? null,
        applicationError: result?.applicationError ?? null,
        failure: row.outcome === "failure" ? failureDetail(call, row) : null,
        ...(row.advice && { [ADVICE]: row.advice }),
        ...(row.outcome === "failure" && call?.apiResults?.length && { [returnedFacts]: entryFacts(call) }),
        // Copilot's own record of the call as WIRE kept it (saved to a file, how full the context was, Copilot's failure type and step),
        // beside WIRE's own reading and never instead of it. null: WIRE didn't keep these for the call; a null field: not recorded, never 0.
        copilotFacts: row.copilotFacts ?? null,
        // Whether this call was real paging or the same fetch again, in WIRE's own sentences (`plain`); never a cause.
        fetchPattern: row.fetchPattern ?? null,
        // The model that answered, named as WIRE's screens name it, so a failure list can say which model was behind each one.
        ...(row.outcome === "failure" && row.responseModel && { model: typeof names?.[row.responseModel] === "string" && names[row.responseModel].trim() ? names[row.responseModel].trim() : row.responseModel }),
        // WIRE's own name for what kind of failure this was ("Not delivered to Work IQ"), as its card shows it.
        // Only a kind that says something: a failure WIRE couldn't classify ("Unrecognized error") is named by its recorded code or message instead.
        ...(row.outcome === "failure" && row.failureTitle && !["unknown", "not-recorded"].includes(row.failureKind) && { failureTitle: row.failureTitle }),
        ...(row.failureBasis === "returned-entry" && { failureBasis: row.failureBasis }),
        ...(row.failureKind && { [KIND]: kindOfCall(row, call) }),
        ...(row.outcome === "failure" && row.failureCode && { [REASON_CODES]: [row.failureCode] }),
        evidenceUrl: evidenceUrl(origin, scenario),
    };
}

function totals(value) {
    if (!value) return null;
    return {
        calls: value.total, succeeded: value.success, failed: value.failure, noResultRecorded: value.unknown,
        partial: value.partial, transport: value.transport,
        successPercent: value.successRate?.percent == null ? null : Math.round(value.successRate.percent * 10) / 10,
    };
}

function newestFirst(a, b) { return String(b.startedAt ?? "").localeCompare(String(a.startedAt ?? "")); }


// Whether the times an answer lists fall in more than one year, on WIRE's clock: then each time names its year.
const yearSpans = new WeakMap();
function spansYears(snapshot) {
    const data = snapshot?.data;
    if (!data || typeof data !== "object") return false;
    if (!yearSpans.has(data)) {
        const { timeZone } = snapshot.context ?? {};
        const year = new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric" });
        const years = new Set([...(data.analytics?.calls ?? []).map(call => call.startedAt), ...(data.scenarios ?? []).flatMap(item =>
            [item.userPrompt?.sourceTimestamp, ...(item.toolCalls ?? []).map(call => call.completedAt)])]
            .filter(value => value && !Number.isNaN(Date.parse(value))).map(value => year.format(new Date(value))));
        yearSpans.set(data, years.size > 1);
    }
    return yearSpans.get(data);
}

// The time a WIRE card shows ("Recorded Dec 3, 2:54 PM"): the message's own time, else its first
// timed call, so the agent names a card the way the user sees it.
function cardTime(snapshot, scenario, own, contextAsked = false) {
    const starts = own.map(call => call.startedAt).filter(value => value && Number.isFinite(Date.parse(value))).sort();
    const times = [scenario.userPrompt?.sourceTimestamp, starts[0], scenario.capturedAt];
    const index = times.findIndex(value => value && Number.isFinite(Date.parse(value)));
    const when = times[index] ?? null;
    const { timeZone, locale } = snapshot.context;
    const clock = { recordedAt: when, recorded: when ? new Intl.DateTimeFormat(locale, { timeZone, ...(spansYears(snapshot) && { year: "numeric" }), month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(when)) : null };
    if (contextAsked) {
        const size = scenario.promptSize;
        const chatState = scenario.chatState ?? snapshot.data.analytics?.calls?.find(row => row.scenarioId === scenario.scenarioId)?.chatState;
        const row = snapshot.data.analytics?.calls?.find(item => item.scenarioId === scenario.scenarioId && item.toolCallId === own[0]?.toolCallId);
        const { author, chat, surface } = requestOf(scenario, row, null, { parts: true });
        clock.requestContext = {
            // Who sent the prompt, as the request line and the reader say it: a question about when or how big it was can also ask who sent it.
            author,
            // The chat as the request line says it. The names WIRE stores for a missing or withheld name aren't one.
            chat: [!NO_CHAT_NAME.test(scenario.sourceSessionName) && chat, surface].filter(Boolean).join(", ") || null,
            promptSize: size ? { state: size.state, characters: size.characters ?? null, bytes: size.bytes ?? null, ...(size.typed === false && { typed: false }) } : null,
            promptRecordedAt: index === 0 ? when : null, cardTimeSource: ["prompt", "first timed call", "capture"][index] ?? null,
            association: scenario.promptAssociation ?? null, chatOrigin: chatOrigin(scenario),
            chatState: ["active", "archived", "deleted"].includes(chatState) ? chatState : null,
            project: scenario.projectId || scenario.project ? "associated" : null,
        };
    }
    return clock;
}

// What a failed request was, from what WIRE recorded for it, in one line: a short excerpt of the prompt (or why WIRE has none),
// who wrote it, the model that answered, the chat and app it came from, and when. A field WIRE didn't record says so; none is guessed.
// The history location isn't a claim about which client made an individual call.
function chatOrigin(scenario) {
    if (Object.hasOwn(scenario, "chatOrigin")) return Object.hasOwn(SURFACES, scenario.chatOrigin) ? scenario.chatOrigin : null;
    if (!["copilot-app", "copilot-app-chat"].includes(scenario.sourceHost)) return null;
    const qualified = /^(cli-windows|cli-wsl)\./.exec(scenario.sourceSessionId ?? "")?.[1];
    if (scenario.sourceOrigin === undefined) return qualified ?? "app";
    return Object.hasOwn(SURFACES, scenario.sourceOrigin) && (!qualified || qualified === scenario.sourceOrigin) ? scenario.sourceOrigin : null;
}
const NO_CHAT_NAME = /^(?:Copilot )?chat name (?:not recorded|withheld)$/i;
// What tells one request from another at the same time: its chat's own name, never WIRE's words for a missing one or the chat's ID, then its first calls by service.
function choiceOf(scenario, named, calls) {
    const name = named ? String(scenario.sourceSessionName ?? "").replace(/\s+/g, " ").trim() : "", own = name && !NO_CHAT_NAME.test(name) && ![scenario.sourceSessionId, chatOf(scenario)?.split("\n")[1]].includes(name);
    const names = [...new Set(calls.map(({ tool, endpoint, serviceReading: reading }) => { const what = [tool, endpoint?.path].filter(Boolean).join(" "); return reading?.services?.length ? `${reading.label} (${what})` : what; }))];
    return [own && `"${name.length > 60 ? `${name.slice(0, 60).replace(/\s+\S*$/, "")}…` : name}" chat`, `${names.slice(0, 2).join(", ")}${names.length > 2 ? ` and ${names.length - 2} more` : ""}`].filter(Boolean).join(" · ");
}
function chatOf(item) {
    const origin = chatOrigin(item);
    const raw = typeof item.sourceSessionId === "string" && item.sourceSessionId ? /^(?:cli-windows|cli-wsl)\.(.+)$/.exec(item.sourceSessionId)?.[1] ?? item.sourceSessionId : null;
    return origin && raw ? `${origin}\n${raw}` : null;
}
// Copilot displays the raw ID. Analyze filters on the exact retained key, which includes the CLI origin.
function chatDayScope(scenario, sessionId, context, timeZone) {
    const origin = context.chatOrigin;
    if (!origin || !context.promptRecordedAt || !sessionId || scenario.sourceOrigin !== undefined && scenario.sourceOrigin !== origin) return null;
    const key = scenario.sourceSessionId;
    if (!key || key !== (origin === "app" ? sessionId : `${origin}.${sessionId}`) || /^(cli-windows|cli-wsl)\./.test(sessionId)) return null;
    const day = civilDay(new Date(context.promptRecordedAt), timeZone);
    return { from: day, to: day, filters: { sourceSessionIds: [key] } };
}
// With excerpt: false (for files meant for others), the line leaves the prompt out and keeps who wrote it, the model and the chat.
// A model is named as WIRE's screens name it (its `modelNames`), in plain words; an ID WIRE has no name for stays as recorded.
// With parts: true, the same facts come back one by one ({ asked, author, model, chat, surface }), so a list can say shared ones once. When the
// first model request is unknown but some effort is recorded, `firstUnknown` is the model as said without that effort.
const rawModel = (scenario, row = {}) => row?.responseModel ?? (["recorded", "partial"].includes(scenario.originalModel?.status) ? scenario.originalModel.value : null);
function recordedModel(scenario, names, row = {}) {
    const model = rawModel(scenario, row);
    return model && typeof names?.[model] === "string" && names[model].trim() ? names[model].trim() : model;
}
export function requestOf(scenario, row = {}, when = null, { excerpt = true, names = null, parts = false } = {}) {
    if (!scenario) return null;
    const prompt = scenario.userPrompt ?? {};
    const text = String(prompt.text ?? "").replace(/\s+/g, " ").trim();
    const asked = text ? `"${text.length <= 100 ? text : `${text.slice(0, 100).replace(/\s+\S*$/, "")}…`}"`
        : `no prompt text (${String(scenario.promptSize?.notice ?? "WIRE couldn't read it").replace(/\.$/, "")})`;
    const actor = row?.promptAuthor ?? prompt.authorship?.actor;
    const author = actor === "user" ? "written by you" : actor === "agent" ? `written by an agent${prompt.authorship?.basis === "autopilot" ? " (autopilot)" : ""}` : "author not recorded";
    const named = recordedModel(scenario, names, row);
    // The effort this prompt itself ran at, or the gap in this reading.
    // Never the chat's starting setting: every prompt has its own.
    const receipt = scenario.runFactsReading?.requestEffort;
    const ran = receipt && Object.hasOwn(receipt, "first") ? receipt.first : promptModelRequests(receipt, names)[0];
    // With the first request unknown, one effort speaks for the prompt only when the record is complete and every model call has it, on the model
    // this line names. Otherwise the card has what was recorded.
    const all = receipt?.first === null ? receipt.requests ?? [] : [], model = rawModel(scenario, row);
    const some = all.some(request => request.status === "recorded"), same = some && model && receipt.partial === false
        && all.every(request => request.status === "recorded" && request.effort === all[0].effort && request.model === model);
    // Neither is ever longer than the words it stands in for, and takes their room while an answer is laid out.
    const one = same && effortWords(all[0].effort), known = one && one.length <= NO_EFFORT.length ? one : "Effort recorded; details in WIRE";
    const effort = some ? inRoomOf(known)
        : !ran ? NO_EFFORT : ran.status === "recorded" && ran.effort ? effortWords(ran.effort) : `effort ${{ "not-kept": "not kept", unreadable: "not readable", conflicting: "conflicting" }[ran.status] ?? "not recorded"}`;
    const surface = SURFACES[chatOrigin(scenario)] ?? null;
    const chat = scenario.sourceSessionName ? `"${scenario.sourceSessionName}" chat${surface ? `, ${surface}` : ""}` : surface;
    const answered = named ? `model ${named}` : "model not recorded";
    if (parts) return { asked, author, model: `${answered}${effort ? ` · ${effort}` : ""}`, ...(some && { firstUnknown: `${answered} · ${NO_EFFORT}` }), chat: scenario.sourceSessionName ? `"${scenario.sourceSessionName}" chat` : null, surface };
    // Only a prompt timestamp can identify when the request was made.
    return [excerpt && asked, author, answered, effort, chat, when && `asked ${when}`].filter(Boolean).join(" · ");
}

// Calls in one request whose result was too large to hand to the model (Copilot gave it a file instead), each with how full the
// chat was, in WIRE's drawer words, then why that matters, once.
export function copilotNotesOf(calls) {
    const large = calls.filter(call => call.copilotFacts?.plain?.largeResult);
    return large.length ? [...large.map(call => `- ${call.tool}${call.started ? `, ${call.started}` : ""}: ${call.copilotFacts.plain.largeResult}`
        + (call.copilotFacts.plain.chatFullness ? `; chat ${call.copilotFacts.plain.chatFullness}` : "")),
        large.find(call => call.copilotFacts.plain.whyFile)?.copilotFacts.plain.whyFile].filter(Boolean).join("\n") : null;
}
// A chat's reasoning effort in WIRE's words ("High effort", "Extra high effort"); none when not recorded.
export const effortWords = value => typeof value === "string" && value.trim()
    ? `${value.trim().toLowerCase() === "xhigh" ? "Extra high" : value.trim()[0].toUpperCase() + value.trim().slice(1).toLowerCase()} effort` : null;
// Current snapshots supply request order and a separate first receipt. Arrival time is only a legacy fallback.
const EFFORT_GAP = { "not-recorded": "effort not recorded on its model request", "not-kept": "effort not kept (WIRE saved its model request before it kept effort)",
    unreadable: "an effort WIRE can't read", conflicting: "effort not shown (WIRE has conflicting records of its model request)" };
export function promptModelRequests(requestEffort, names = null) {
    const name = model => typeof model === "string" && model ? typeof names?.[model] === "string" && names[model].trim() ? names[model].trim() : model : "a model not recorded";
    const requests = [...(requestEffort?.requests ?? [])];
    if (!Object.hasOwn(requestEffort ?? {}, "first")) requests.sort((a, b) => String(a.at ?? "").localeCompare(String(b.at ?? "")));
    return requests.map(request => ({ at: request.at ?? null,
        status: request.status, effort: request.status === "recorded" ? request.effort : null,
        text: request.status === "recorded" ? `${name(request.model)} at ${effortWords(request.effort)}` : `${name(request.model)}, ${EFFORT_GAP[request.status] ?? EFFORT_GAP["not-recorded"]}` }));
}
// Asked which model and effort a prompt used: that prompt's own first, then any change later in it. Never the chat's starting setting,
// a later call's effort or a guess; a gap is said as one.
export function promptEffortLines(reading, names, local = iso => iso, responseModel = null) {
    const receipt = reading?.requestEffort, runs = promptModelRequests(receipt, names);
    if (receipt?.first === null) {
        const known = [...new Set(runs.map(run => run.text))];
        return [`- The first model request's model and effort are unknown${receipt.partial ? " (partial record)" : ""}.`,
            ...(known.length ? [`- Recorded model calls, without assuming which came first: ${known.join("; ")}`] : [])].join("\n");
    }
    const first = receipt?.first ? promptModelRequests({ requests: [receipt.first] }, names)[0] : runs[0];
    if (!first) {
        const gap = reading?.requestEffort === null ? "not recorded" : "not kept (WIRE has no record of its model requests)";
        return responseModel ? `- Recorded response model: ${responseModel}; effort ${gap}` : `- That prompt's model and effort: ${gap}`;
    }
    const changes = runs.filter((run, index) => index && run.text !== runs[index - 1].text);
    const time = run => Object.hasOwn(receipt, "first") ? "" : `${local(run.at) ?? "At a time not recorded"}: `;
    return [`- That prompt used ${first.text}${receipt.partial ? " (partial record)" : ""}`, ...(changes.length ? ["- It changed later in that prompt:", ...changes.map(run => `  - ${time(run)}${run.text}`)] : [])].join("\n");
}
function modelUsageOf(usage, names) {
    if (!usage) return null;
    const counts = ({ total, tokens }) => ({ input: total - tokens.output, output: tokens.output,
        freshInput: tokens.freshInput, cacheRead: tokens.cacheRead, cacheWrite: tokens.cacheWrite });
    const { input, ...rest } = counts(usage);
    return { grossInput: input, ...rest, steps: usage.steps.map((step, i) => ({
        model: names?.[step.model] || step.model, at: step.at, ...counts(step),
        ...(step.subagent && { subagent: true }), ...(usage.answer?.step === i && { finalAnswer: true }),
    })) };
}
// Use only the drawer's verified figures. A change in input is neither the size of the result text nor a charge per tool call.
export function tokenLinesOf(scenario) {
    const { usage, usageSources, usageGap, usageProgress, usageUnfinished } = scenario;
    if (!usage) {
        const reason = ["writing", "seen"].includes(usageProgress?.state) ? "WIRE hasn't verified the end of this response."
            : usageGap === "partial-receipts" ? "Some model calls have no token counts."
            : usageGap === "shared-model-charge" ? "Different prompts claim the same model charge."
            : ["conflicting-link", "conflicting-receipt", "receipt-source-conflict"].includes(usageGap) ? "The records disagree about this request."
            : null;
        return ["WIRE has no verified token count for this prompt.", reason].filter(Boolean).join("\n");
    }
    const p = usage.prompt, output = usage.tokens.output, final = usage.answer?.output;
    const n = value => value.toLocaleString("en-US");
    const tokens = value => `${n(value)} token${value === 1 ? "" : "s"}`;
    const lines = [`Input added: ${p?.input == null ? "unavailable" : tokens(p.input)}; Copilot output: ${tokens(output)}.`];
    if (p?.input == null) {
        lines.push(!p && usage.steps?.length && usage.steps.every(step => step.subagent) ? "Only sub-agent model calls were recorded. WIRE can't measure the input added to the main chat."
            : !p ? "WIRE has no separate count for the input this prompt added."
            : p.reason === "call-before-unmetered" ? "The preceding model request had no token count. WIRE can't separate this prompt's input from earlier context."
            : "WIRE has no count for the preceding model request, so it can't separate this prompt's input from earlier context.");
        if (p?.work) lines.push(`Later model calls added ${tokens(p.work)}; that isn't the full input for this prompt.`);
    } else if (!usageSources) {
        lines.push("This WIRE version doesn't provide the split between the message, tool results and other context.");
    } else {
        if (p.basis !== "condensed") lines.push(`- ${p.basis === "chat-start" ? "Copilot setup, prompt and attached context" : "Prompt and attached context"}: ${tokens(usageSources.message)}.`);
        if (usageSources.tools.length > 1) lines.push(`Linked tool results together: ${tokens(usageSources.tools.reduce((sum, group) => sum + group.tokens, 0))}.`);
        for (const group of usageSources.tools) lines.push(`- ${group.tool} results: ${tokens(group.tokens)}.`);
        if (usageSources.other) lines.push(`- Other tools and context: ${tokens(usageSources.other)}.`);
        if (!usageSources.tools.length) lines.push("WIRE couldn't link any of this growth to a Work IQ result, so results aren't shown separately. That doesn't mean the tools returned nothing.");
    }
    // What the input was measured from, in the reader's words ("How WIRE counted input").
    if (p?.input != null) lines.push({
        "chat-start": "This prompt started the chat, so its input includes Copilot's setup.",
        condensed: "The first request was smaller than the one before this prompt. WIRE counted growth after that first request.",
        cache: "WIRE counted what Copilot didn't already have cached.",
    }[p.basis] ?? "WIRE measured growth since the last model request before this prompt.");
    // Each smaller request in the reader's words: one Copilot's recorded history trim explains is named as that trim; the others
    // leave a separate request open.
    if (p?.condensed?.length) {
        const list = items => new Intl.ListFormat("en", { type: "conjunction" }).format([...items.slice(0, 3).map(c => `${n(c.from)} to ${n(c.to)}`),
            ...(items.length > 3 ? [`${n(items.length - 3)} more`] : [])]);
        const trimmed = p.condensed.filter(c => c.trim), open = p.condensed.filter(c => !c.trim);
        if (trimmed.length) {
            const one = trimmed.length === 1;
            lines.push(`${one ? "One request was" : `${n(trimmed.length)} requests were`} smaller than the one before ${one ? "it" : "each"} (${list(trimmed)} tokens) because Copilot ${
                one ? `${trimmed[0].trim.kind === "truncation" ? "truncated" : "summarized"} the chat history between them` : "trimmed the chat history before each"}. ${one ? "It adds" : "They add"} nothing.`);
        }
        if (open.length) {
            const one = open.length === 1;
            lines.push(`${one ? `${trimmed.length ? "Another" : "One"} request was` : `${n(open.length)} ${trimmed.length ? "other " : ""}requests were`} smaller than the one before ${one ? "it" : "each"} (${
                list(open)} tokens): Copilot condensed the conversation or sent ${one ? "a separate request" : "separate requests"}, and the records don't say which. ${
                one ? "It adds" : "They add"} nothing.${p.afterSmaller ? ` If ${one ? "it was" : "they were"} separate, some of what's counted after ${one ? "it" : "them"} was already in the conversation.` : ""}`);
        }
    }
    if (p?.reread != null) lines.push(`Re-read from cache: ${tokens(p.reread)}, not added input.`);
    else if (p) lines.push("Re-read context: no separate count available.");
    if (p?.input != null && p.resent) lines.push(`Re-sent context: ${tokens(p.resent)}, not added input.`);
    if (p?.own) lines.push(`Earlier Copilot replies read again (${tokens(p.own)}) count only once, in output.`);
    if (usage.steps?.some(step => step.subagent)) lines.push("Output includes sub-agent writing; a sub-agent's own input isn't added to the main chat.");
    if (final != null) lines.push(`Final answer: ${tokens(final)}; working steps: ${tokens(output - final)}.`);
    else lines.push(usageUnfinished ? "This exchange stopped before a final answer." : "WIRE can't separate final-answer tokens from working steps.");
    return lines.join("\n");
}

// The chat's setup as WIRE's drawer reads it: its effort and Copilot version, each "not recorded" (null) or "not kept" (no setup).
const setupOf = setup => setup ? { copilotVersion: setup.copilotVersion ?? null, reasoningEffort: setup.reasoningEffort ?? null,
    effort: effortWords(setup.reasoningEffort) ?? "Effort not recorded", version: setup.copilotVersion ?? "Not recorded" }
    : { effort: "Effort not kept", version: "Not kept" };

// How one request ended, as one sentence for "why did this fail?". A restart, the next prompt or a gap shows no ending.
export function endingOf(run) {
    const { kind, text } = run?.kept ? run.ending ?? {} : {}, said = text?.slice(text.indexOf(": ") + 2);
    if (kind === "finished") return "Copilot sent its final reply.";
    if (text?.startsWith("Stopped: ")) return `The request was stopped. ${said[0].toUpperCase()}${said.slice(1)}.`;
    const stop = /[.!?]$/.test(text ?? "") ? "" : ".";
    return ["error", "timeout", "limit"].includes(kind) ? `The request ended with an error. ${text}${stop}` : ["crash", "closed"].includes(kind) ? `${text}${stop}` : "WIRE can't tell how this request ended.";
}
// Who or what stopped a request, as its title says it.
const STOPPED_BY = { you: "The person stopped the request", copilot: "Autopilot's AI credit limit stopped the request", "remote-command": "A remote command stopped the request",
    "mcp-server": "A stop request passed on by an MCP server ended the request" };
// The same for an issue: what WIRE says of the ending, apart from Copilot's own error text and codes, and the person never "you".
function issueEnding(run) {
    const ending = run?.kept ? run.ending ?? {} : {}, { kind, actor, text, errorCode, statusCode } = ending;
    // Only a recorded stop has a reason, a credit limit's too; the same kind without one is a chat error.
    const stopped = kind === "stopped" || "reason" in ending, failed = !stopped && ["error", "timeout", "limit"].includes(kind), crashed = kind === "crash";
    const plain = failed ? "The request ended with an error." : crashed ? "Copilot crashed." : stopped && actor === "you" ? "The request was stopped. The person stopped it in the chat."
        : kind === "no-end-yet" ? "WIRE has no recorded end for this request. It may still have been running, or closed without a record." : endingOf(run);
    return {
        plain, record: failed || crashed ? text : null, codes: [errorCode, statusCode && `HTTP ${statusCode}`].filter(Boolean),
        // How it ended before a final reply, for the title.
        early: failed ? "The request ended with an error" : crashed ? "Copilot crashed" : stopped ? STOPPED_BY[actor] ?? "The request was stopped"
            : kind === "closed" ? "Copilot shut the chat down before a final reply" : null,
    };
}
// How one request ran, from WIRE's run reading (the snapshot's `runFactsReading`), as ready lines: how it ended and who ended it
// (only what Copilot recorded), each history trim with the Work IQ calls that came after it, and each model switch, with times.
// A reading WIRE doesn't have is "not kept", never "none".
export function runLinesOf(reading, calls = [], local = iso => iso) {
    const run = reading?.run;
    if (!run || run.kept === false) return `- How it ran: ${run?.text ?? "Not kept: WIRE has no record of how this request ran"}`;
    const plain = run.plain ?? {};
    const derived = run.ending?.basis === "derived" ? " (WIRE's reading of the order of events Copilot recorded, not a recorded cause)" : "";
    const timed = [...calls].filter(call => call.startedAt).sort((a, b) => a.startedAt.localeCompare(b.startedAt));
    const after = at => timed.filter(call => Date.parse(call.startedAt) > Date.parse(at));
    const completedTrim = trim => trim.scope === "main" && (trim.kind === "truncation" || trim.kind === "compaction" && trim.success === true);
    const trims = (run.trims ?? []).map(trim => {
        if (!completedTrim(trim)) return `  - ${trim.text}, at ${local(trim.at) ?? "a time not recorded"}`;
        const later = after(trim.at), shown = later.slice(0, 5).map(call => `${call.tool} at ${call.started ?? local(call.startedAt)}`);
        return `  - ${trim.text}, at ${local(trim.at) ?? "a time not recorded"}; ${later.length ? `Work IQ calls after it: ${shown.join(", ")}${later.length > 5 ? `, and ${later.length - 5} more` : ""}` : "no Work IQ call after it"}`;
    });
    const switches = (run.modelSwitches ?? []).map(change => `  - ${change.text}, at ${local(change.at) ?? "a time not recorded"}`);
    // Copilot's errors (each with the IDs Copilot recorded on that error, never a Work IQ call's), warnings and sub-agents that didn't
    // finish, as the reader's Source details list them. An empty list is "none recorded", or "none seen" when part of the run wasn't read.
    const none = run.complete === false ? "none seen; part of this run wasn't read" : "none recorded";
    const listed = (label, items, line) => items.length ? [`- ${label}:`, ...items.map(item => `  - ${line(item)}, at ${local(item.at) ?? "a time not recorded"}`)] : [`- ${label}: ${none}`];
    const errorIds = error => [error.serviceRequestId && `Copilot service request ID ${error.serviceRequestId}`, error.providerCallId && `provider call ID ${error.providerCallId}`].filter(Boolean).join(", ");
    const problems = [...listed("Copilot chat errors", requestErrors(run), error => `${error.text}${error.scope === "sub-agent" ? " (in a sub-agent)" : ""}${errorIds(error) ? ` (${errorIds(error)})` : ""}`),
        ...listed("Copilot warnings", run.warnings ?? [], warning => warning.text), ...listed("Sub-agents that didn't finish", run.subAgents ?? [], agent => agent.text)];
    // The skills Copilot recorded loading: for this request, then earlier in the chat. A load is never tied to one call.
    const skills = reading?.skills;
    const loads = skills?.kept ? (skills.loaded ?? []).map(load => `  - ${load.text}, at ${local(load.at) ?? "a time not recorded"}`) : [];
    const skillLines = !skills ? [] : [loads.length ? `- Skills Copilot loaded for this request${skills.complete ? "" : " (part of this request wasn't read, so there may be more)"}:`
        : `- Skills Copilot loaded for this request: ${skills.plain?.loaded ?? "not recorded"}`, ...loads,
        ...(skills.kept ? [`- Skills loaded earlier in this chat: ${skills.plain?.earlier ?? "not recorded"}`] : [])];
    return [`- How it ended: ${plain.ending ?? run.ending?.text ?? "not recorded"}${derived}`, `- Who ended it: ${plain.endedBy ?? run.endedBy?.text ?? "not recorded"}`,
        trims.length ? run.trims.every(completedTrim) ? "- Chat history trimmed:" : "- History changes and summary attempts:" : `- Chat history trimmed: ${plain.trims ?? "not recorded"}`, ...trims,
        switches.length ? "- Model switches:" : `- Model switches: ${plain.modelSwitches ?? "not recorded"}`, ...switches, ...problems, ...skillLines].join("\n");
}

// A period's reading of real paging against fetching again (WIRE's `fetchPatterns`), as ready lines: each share percentage first with
// its count, and what it's out of. Order only, never a cause; "can't tell" is never a loop, and unavailable is never "no next page".
export function fetchLinesOf(summary) {
    if (!summary?.calls) return null;
    // The standard share phrase, "0% (0 of 3 calls)": a count outside its parentheses reads as a different figure and gets reworded.
    const of = (share, unit) => share?.text ? share.text.replace(/\)$/, ` of ${share.of.toLocaleString("en-US")} ${unit})`) : null;
    const { nextPage: page = {}, repeats = {}, afterLargeResult: large = {}, afterHistoryTrim: trim = {} } = summary;
    const coverage = [[page.present, "pointed to another page"], [page.absent, "had no next page link"],
        [page.unavailable, "had unreadable page information"], [page.noResult, "had no result to check"]];
    const kept = page.kept?.count;
    const share = count => `${Math.round(count / kept * 1000) / 10}% (${count} of ${kept})`;
    const parts = coverage.filter(([value]) => value?.count).map(([value, meaning]) => `${share(value.count)} ${meaning}`);
    const other = kept - coverage.reduce((sum, [value]) => sum + (value?.count ?? 0), 0);
    if (other > 0) parts.push(`${share(other)} were not classified`);
    if (page.savedToFile?.count) parts.push(`${share(page.savedToFile.count)} were saved to files (included in unreadable)`);
    if (page.notKept?.count) parts.push(`page information wasn't kept for ${of(page.notKept, "Work IQ tool calls")}`);
    return [
        repeats.calls?.count === 0 && `- WIRE can't tell whether a fetch was the next page or repeated an earlier request. It linked ${of(repeats.calls, "calls")} to an earlier fetch in the same request.`,
        parts.length && `- Page information: ${parts.join("; ")}.`,
        repeats.calls?.count && `- Calls repeating an operation an earlier call in the same request asked for: ${of(repeats.calls, "Work IQ tool calls")}, in ${repeats.interactions ?? 0} interaction${repeats.interactions === 1 ? "" : "s"}`
            + (repeats.calls.count ? `. Of those repeats: ${repeats.differentDetails ? `paging indicated ${repeats.nextPage.text}, matching request details ${repeats.matchingDetails.text}, different request details ${repeats.differentDetails.text}`
                : `the next page ${repeats.nextPage?.text ?? "0% (0)"}, fetched again ${repeats.fetchedAgain?.text ?? "0% (0)"}`}, can't tell ${repeats.unclear?.text ?? "0% (0)"}` : ""),
        large.calls?.of && `- After a large result: ${of(large.calls, "repeats excluding known next pages")}, in ${large.interactions ?? 0} interaction${large.interactions === 1 ? "" : "s"}`
            + (large.unclear ? `; ${large.unclear} may have been next pages` : ""),
        trim.calls?.of && `- After Copilot trimmed the chat history: ${of(trim.calls, "repeats excluding known next pages")}, in ${trim.interactions ?? 0} interaction${trim.interactions === 1 ? "" : "s"}${trim.trimsKept && trim.trimsKept.count < trim.trimsKept.of ? ` (trims kept for ${of(trim.trimsKept, "such repeats")})` : ""}`
            // A trim record WIRE read only in part can hide a trim, so none recorded there doesn't rule one out.
            + (trim.trimsPartial?.count ? `; the trim record was only partly read for ${of(trim.trimsPartial, "such repeats")}, so a trim before those can't be ruled out` : "")
            // A trim WIRE can't place between the linked calls is said apart, never counted as between them or as none.
            + (trim.timingUnknown?.count ? `; for ${of(trim.timingUnknown, "such repeats")} Copilot trimmed after the earlier call started, but that call's completion time wasn't recorded, so WIRE can't tell whether the trim came between them` : "")
            + (trim.duringEarlierCall?.count ? `; for ${of(trim.duringEarlierCall, "such repeats")} Copilot trimmed while the earlier call was still running, which isn't counted as between them` : ""),
        summary.meaning && `- ${summary.meaning}`,
    ].filter(Boolean).join("\n");
}
// A period's reading of how requests ran (WIRE's `runFacts`), as ready lines; requests WIRE read before it kept these are "not kept", never none.
const ENDINGS = { finished: "Finished", stopped: "Stopped", limit: "Hit a Copilot limit", timeout: "Timed out", error: "Ended on an error", crash: "Copilot crashed",
    closed: "Chat closed", interrupted: "Interrupted (WIRE's reading of the order of events)", "no-recorded-end": "No end recorded (WIRE's reading of the order of events)", "no-end-yet": "No end recorded yet" };
export function runFactLinesOf(summary) {
    if (!summary?.interactions) return null;
    const list = items => (items ?? []).map(item => `${ENDINGS[item.label] ?? item.label} ${item.text}`).join(", ");
    const kept = summary.kept?.count ?? 0;
    // Trims and switches are counted only over the requests WIRE read whole: one it didn't read whole could hold either, so those are
    // said as unknown, never counted as none.
    const whole = summary.readWhole, notWhole = whole && Number.isFinite(whole.of) && Number.isFinite(whole.count) ? whole.of - whole.count : 0;
    const unresolved = whole?.count - summary.trimmed?.of;
    const wholeOf = n => whole ? `the ${n.toLocaleString("en-US")} request${n === 1 ? "" : "s"} WIRE read whole` : `${n.toLocaleString("en-US")} requests`;
    const unread = what => notWhole > 0 ? `; ${notWhole.toLocaleString("en-US")} more ${notWhole === 1 ? "wasn't" : "weren't"} read whole, so whether ${notWhole === 1 ? "it was" : "they were"} ${what} isn't known` : "";
    return [
        `- Requests with how they ran kept: ${summary.kept?.text ?? "0% (0)"} of ${summary.interactions.toLocaleString("en-US")}${summary.notKept?.count ? `; not kept for ${summary.notKept.text}` : ""}`,
        kept && `- How they ended, of those ${kept}: ${list(summary.endings)}`,
        kept && `- Who ended them, as Copilot recorded it: ${(summary.endedBy ?? []).map(item => `${item.label} ${item.text}`).join(", ")}`,
        unresolved > 0 ? `- History trimmed: ${summary.trimmed.of ? `${summary.trimmed.text} of ${summary.trimmed.of} requests with a known outcome` : "unknown"}; ${unresolved} read whole with an unresolved summary outcome${unread("trimmed")}`
            : summary.trimmed?.of && `- Copilot trimmed the chat history in ${summary.trimmed.text} of ${wholeOf(summary.trimmed.of)}${unread("trimmed")}`,
        summary.modelSwitched?.of && `- The model was switched mid-chat in ${summary.modelSwitched.text} of ${wholeOf(summary.modelSwitched.of)}${unread("switched")}`,
        // Calls with no agent kept are counted apart: none of them is shown to be the main agent's or a sub-agent's.
        summary.agents?.byAgent?.length && `- Agents behind the Work IQ calls, of the ${summary.agents.kept?.count ?? 0} with an agent kept: ${summary.agents.byAgent.map(item => `${item.label} ${item.text}`).join(", ")}`
            + (Number.isSafeInteger(summary.agents.calls) && summary.agents.calls > (summary.agents.kept?.count ?? 0)
                ? (n => `; no agent kept for ${Math.round(n / summary.agents.calls * 1000) / 10}% (${n}) of the ${summary.agents.calls} calls, so which agent made ${n === 1 ? "it" : "them"} isn't known`)(summary.agents.calls - (summary.agents.kept?.count ?? 0)) : ""),
    ].filter(Boolean).join("\n");
}

// The IDs Copilot shows for one request, each labelled for what it is, as ready lines: the chat's Copilot session ID, and per Work IQ call
// the model request that started it and Work IQ's own request ID. A tool call, turn or event ID is never given as a request ID, and an ID
// WIRE doesn't have is said plainly, never filled in. `supportFirst`: failed calls come before the session ID,
// each ID said to be for support, with what failed when `withErrors` is set too. The other calls with no ID are only counted.
const MODEL_REQUEST = {
    "fingerprint-only": "model request ID not kept (WIRE keeps only a fingerprint of it)",
    "not-confirmed": "no confirmed model request ID (the ID on its usage record isn't on a recorded model response, so it may be another kind of ID)",
    "not-linked": "no model request linked to this call",
    conflicting: "no confirmed model request ID (Copilot's records disagree about the link to this call)",
    unavailable: "model request ID not available from this WIRE",
    unread: "model request ID not read (WIRE couldn't read it just now)",
};
const requestErrors = run => (run.errors ?? []).filter(error => error.linkedToPrompt !== false);
export function idLinesOf(ids, calls, fallbackSession, run = null, local = iso => iso, supportFirst = false, withErrors = false) {
    const sessionId = ids?.sessionId ?? fallbackSession ?? null;
    const byCall = new Map((ids?.calls ?? []).map(entry => [entry.toolCallId, entry.modelRequest]));
    const timed = [...calls].sort((a, b) => String(a.startedAt ?? "").localeCompare(String(b.startedAt ?? "")));
    // Copilot's chat errors in this request, each with the two IDs Copilot recorded on that error: its service request ID and the
    // provider's call ID. They belong to the error, never to a Work IQ call.
    const errors = run?.kept === false || !run ? [`- Copilot chat errors: not kept (WIRE read this request before it kept them)`]
        : !requestErrors(run).length ? [`- Copilot chat errors: ${run.complete === false ? "none seen; part of this request wasn't read" : "none recorded in this request"}`]
        : requestErrors(run).map(error => `- Copilot chat error at ${local(error.at) ?? "a time not recorded"}${[error.errorType, error.statusCode && `HTTP ${error.statusCode}`].filter(Boolean).length ? ` (${[error.errorType, error.statusCode && `HTTP ${error.statusCode}`].filter(Boolean).join(", ")})` : ""}`
            + `${error.scope === "sub-agent" ? ", in a sub-agent" : ""}: Copilot service request ID ${error.serviceRequestId ?? "not recorded"}; provider call ID ${error.providerCallId ?? "not recorded"}`);
    const unlinked = ids && !ids.unread && timed.length && timed.every(call => !call.failure?.requestId
        && (!byCall.has(call.toolCallId) || byCall.get(call.toolCallId)?.status === "not-linked"));
    const failed = supportFirst ? timed.filter(call => call.outcome === "failure") : [];
    const role = unlinked || failed.length ? "the chat containing the recorded request, not a request ID" : "the chat containing the recorded request";
    const requestOf = call => ids?.unread ? { status: "unread" } : ids ? byCall.get(call.toolCallId) ?? { status: "not-linked" } : { status: "unavailable" };
    const modelId = call => { const { status, id } = requestOf(call); return status === "recorded" && id ? `model request ID ${id} (the model call that started this Work IQ call)` : null; };
    const noModelId = call => MODEL_REQUEST[requestOf(call).status] ?? MODEL_REQUEST["not-linked"];
    const line = call => { const failure = failed.includes(call), workIq = call.failure?.requestId ? `Work IQ request ID ${failure ? "for support: " : ""}${call.failure.requestId}` : "no Work IQ request ID recorded";
        return `- ${call.tool}${call.started ? `, ${call.started}` : ""}: ${[failure && "failed", failure && withErrors && supportError(call), modelId(call) ?? (!failed.length && noModelId(call)), workIq].filter(Boolean).join("; ")}`; };
    // Beside failed calls, the others with neither ID are counted, and so is each reason for a missing model request ID.
    const count = (n, what) => `${n} ${what}${n > 1 ? "s" : ""}`, rest = timed.filter(call => !failed.includes(call)), listed = rest.filter(call => !failed.length || modelId(call) || call.failure?.requestId), others = rest.length - listed.length;
    const reasons = failed.length ? [...Map.groupBy(timed.filter(call => !modelId(call)), noModelId)].map(([text, { length }]) => [length, (length > 1 ? text.replace("this call", "these calls") : text).replace(/^model request ID /, "")]) : [];
    const models = reasons[0]?.[0] === timed.length ? `${timed.length > 1 ? `s, all ${timed.length} calls` : ""}: ${reasons[0][1]}` : `s: ${reasons.map(([n, text]) => `${count(n, "call")}, ${text}`).join("; ")}`;
    return [...failed.map(line), `- Copilot session ID: ${sessionId ? `${sessionId} (${role})` : "not recorded"}`, ...listed.map(line),
        others && `- ${count(others, "other call")}: no Work IQ request ID recorded`, reasons.length && `- Model request ID${models}`, ...errors].filter(Boolean).join("\n");
}

// Drops WIRE's internal row identifier lists, which are long and meaningless to a reader.
const HIDDEN = new Set(["rowIds", "drilldownIds", "issueRowIds", "members", "scenarioIds", "memberIds", "callIds", "meteredRows"]);

// The Work IQ plugin WIRE's collection checks recorded in a source's Copilot home (collection status `sources.<origin>.workIq`), in words.
// What WIRE recorded at one moment, by WIRE's own rule (workIqConnectionAt in WIRE's lib/workiq-connection.mjs), repeated here because
// the plugin can't import WIRE's files: only a moment inside a run of checks is "recorded"; nothing is dated before the check that saw it.
export function workIqAt(log, at) {
    const spans = log?.spans ?? [], t = Date.parse(at);
    if (!spans.length || !Number.isFinite(t)) return { state: "not-recorded" };
    if (log.recordedSince && t < Date.parse(log.recordedSince)) return { state: "before-recording", recordedSince: log.recordedSince };
    if (t < Date.parse(spans[0].observedAt)) return { state: "no-longer-kept", keptSince: spans[0].observedAt };
    for (let i = 0; i < spans.length; i++) {
        const span = spans[i], next = spans[i + 1];
        if (t >= Date.parse(span.observedAt) && t <= Date.parse(span.confirmedAt)) return { state: "recorded", span };
        if (next && t > Date.parse(span.confirmedAt) && t < Date.parse(next.observedAt)) return { state: "between-checks", before: span, after: next };
    }
    return { state: "after-last-check", before: spans.at(-1) };
}
// One check's reading: each Work IQ plugin with its version and on/off, and each server it names with its address. A home with no Work IQ
// plugin says so, and never that Work IQ wasn't used: a GitHub-managed Work IQ connection isn't defined in local configuration.
// Work IQ's SDK version is a different number from the plugin's and Copilot's, and nothing WIRE reads reports it: Copilot's plugin and MCP
// settings have no field for it and its chat records carry none. The reading says so rather than leaving the plugin version to stand in.
const onOff = value => value === false ? "off" : "on";
const NO_SDK = "Work IQ's SDK version isn't reported: Copilot's plugin and MCP settings have no field for it and its chat records include none, so WIRE has none to show; the plugin version isn't the SDK version.";
export function workIqReading(span, versionOnly = false, historical = false) {
    const plugins = span?.plugins ?? [];
    if (!plugins.length) return "no Work IQ plugin installed in its Copilot home; that doesn't mean Work IQ wasn't used, since a GitHub-managed Work IQ connection isn't defined in local configuration and its version and address aren't available";
    return plugins.map(plugin => {
        if (versionOnly) return `plugin ${plugin.version ?? "version not recorded"}`;
        // Each server's on/off is Copilot's MCP setting for that server, apart from the plugin's own on/off; neither says it was reached.
        const servers = (plugin.servers ?? []).map(server => `MCP server ${server.name} ${server.address ? `at ${server.address}${historical && server.partsRemoved ? " (private parts not kept)" : ""}` : server.transport === "stdio" || server.transport === "local" ? "run as a local command, so it has no address"
            : server.partsRemoved ? "with an address WIRE didn't keep, because it could carry a key" : "with no address in its settings"}${server.transport ? ` over ${server.transport}` : ""}, ${historical && server.enabled == null ? "setting not recorded" : server.enabled === false ? "turned off" : "on"} in Copilot's MCP settings`);
        const missing = plugin.mcpConfig === "unreadable" ? ", whose MCP settings WIRE couldn't read" : plugin.mcpConfig !== "read" ? ", with no MCP settings found" : ", naming no MCP server";
        return `Work IQ plugin ${plugin.name ?? plugin.id}${plugin.marketplace ? `@${plugin.marketplace}` : ""} ${plugin.version ? `version ${plugin.version}` : "with no version recorded"} (plugin ${historical && plugin.enabled == null ? "setting not recorded" : onOff(plugin.enabled)})${servers.length ? `, ${servers.join("; ")}` : missing}`;
    }).join("; ");
}
// The source's current reading for collection status, one ready line.
export function workIqStatusLine(label, workIq, at, versionOnly = false) {
    if (!workIq) return null;
    const problem = workIq.lastReadProblem ? ` WIRE couldn't read its Copilot home at the check on ${at(workIq.lastReadProblem.at) ?? "a time WIRE didn't record"}.` : "";
    if (!workIq.current) return `- ${label}: WIRE hasn't recorded its Work IQ plugin yet; it records it at each collection check.${problem}`;
    const { observedAt, confirmedAt } = workIq.current;
    return `- ${label}: ${workIqReading(workIq.current, versionOnly)}. Seen at WIRE's checks ${observedAt === confirmedAt ? `on ${at(observedAt)}` : `from ${at(observedAt)} to ${at(confirmedAt)}`}.${problem}`;
}
// One call's own start time, never the time of the prompt or of collection.
export function workIqRequestLine(label, workIq, iso, at, callDate) {
    const when = callDate ?? at(iso);
    if (!when) return `${label}: WIRE has no call start time to match to a settings check.`;
    if (!workIq) return `${label}: WIRE has no record of its Work IQ plugin for this source.`;
    const found = workIqAt(workIq, iso);
    switch (found.state) {
        case "recorded": return `${label}, at this call's start (${when}): ${workIqReading(found.span, false, true)}.`;
        case "between-checks": return `${label}: no check covered this call (${when}); the check before, on ${at(found.before.confirmedAt)}, recorded ${workIqReading(found.before, false, true)}, and the check after, on ${at(found.after.observedAt)}, recorded ${workIqReading(found.after, false, true)}.`;
        case "after-last-check": return `${label}: no check covered this call (${when}); WIRE's last check was on ${at(found.before.confirmedAt)}.`;
        case "before-recording": return `The Work IQ plugin version is unknown for this call (${when}); WIRE began checking plugin settings for ${label} on ${at(found.recordedSince)}.`;
        case "no-longer-kept": return `${label}: WIRE no longer keeps its Work IQ plugin readings from this call (${when}); the oldest it keeps is from ${at(found.keptSince)}.`;
        default: return `${label}: WIRE hasn't recorded its Work IQ plugin yet, so it has none for this call.`;
    }
}

function workIqForCalls(source, calls, log, at, callDate) {
    if (calls.length === 1) {
        const iso = calls[0].startedAt;
        return { state: workIqAt(log, iso).state, finding: workIqRequestLine(source, log, iso, at, callDate) };
    }
    const groups = new Map();
    for (const call of calls) {
        const when = at(call.startedAt);
        const found = when ? workIqAt(log, call.startedAt) : { state: "unknown-time" };
        const reading = found.state === "recorded" ? workIqReading(found.span, false, true)
            : found.state === "between-checks" ? `no check covered the time between ${at(found.before.confirmedAt)} and ${at(found.after.observedAt)}`
            : found.state === "before-recording" ? `checks started later, on ${at(found.recordedSince)}`
            : found.state === "after-last-check" ? `the last check was earlier, on ${at(found.before.confirmedAt)}`
            : found.state === "no-longer-kept" ? `settings no longer kept before ${at(found.keptSince)}`
            : found.state === "unknown-time" ? "start time not recorded" : "no settings recorded for this source";
        const group = groups.get(reading) ?? { state: found.state, names: [] };
        group.names.push(when ? `${call.tool} at ${when}` : call.tool);
        groups.set(reading, group);
    }
    const [first] = groups.values();
    if (groups.size === 1 && first.state === "recorded") {
        return { state: "recorded", finding: `${source}: the same settings were recorded at every call's start: ${groups.keys().next().value}.` };
    }
    const complete = [...groups.values()].every(group => group.state === "recorded");
    const covered = [...groups.values()].some(group => group.state === "recorded");
    const finding = `${source}: ${complete ? "Work IQ settings differed between calls" : `the Work IQ plugin version and address are unknown for ${covered ? "some" : "all"} calls`}.`;
    const lines = [...groups].map(([reading, group]) => `- ${group.names.join(", ")}: ${reading}.`);
    return { state: groups.size === 1 ? first.state : "mixed", finding, line: [finding, ...lines, "These settings don't identify which server handled the calls."].join("\n") };
}

const CARD_REF = /^card-[a-f0-9]{32}$/;
const HIDDEN_ONE = "The user hid this interaction in WIRE. Don't show, quote, summarize or guess at anything about it, and don't suggest restoring it. Say only that it's hidden.";
// Added to every result while any card is hidden in WIRE, whether or not this result touched hidden activity,
// so its presence says nothing about when or where hidden activity is. Every number in such a result covers
// visible activity only, so nothing can be subtracted to learn how much is hidden.
function withheld(hiding) {
    return hiding ? { hidden: { some: true,
        note: "Some activity is hidden in WIRE. Every count here covers visible activity only. Say the numbers are for visible activity and that some activity is hidden: not how much, not when, nothing about it. Don't suggest restoring it." } } : {};
}

// Counts of calls by outcome, in the shape of WIRE's totals, over visible calls only.
function visibleTotals(rows) {
    const count = outcome => rows.filter(row => row.outcome === outcome).length;
    const success = count("success");
    return { calls: rows.length, succeeded: success, failed: count("failure"), noResultRecorded: count("unknown"),
        partial: count("partial"), transport: count("transport"), successPercent: rows.length ? Math.round(success / rows.length * 1000) / 10 : null };
}

// A small summary of visible calls, used instead of WIRE's aggregate when hidden activity is in scope.
function visibleSummary(rows, { tool = row => row.tool, service = row => row.service, interaction = row => row.interactionId, readings = null } = {}) {
    const by = key => [...rows.reduce((groups, row) => {
        const label = key(row) ?? "Unknown";
        groups.set(label, [...(groups.get(label) ?? []), row]);
        return groups;
    }, new Map())].map(([label, group]) => ({ label, ...visibleTotals(group) })).sort((a, b) => b.calls - a.calls);
    return { basis: "visible activity only", interactions: new Set(rows.map(interaction)).size, totals: visibleTotals(rows), byTool: by(tool),
        byService: by(service).map(group => namedService(group, readings)) };
}

// An older WIRE called the later call's start, and the gap to it, its completion. It gives no end.
const OLDER_LATER = { firstCompletedAfterMs: "laterCallStartAfterMs", firstCompletedAt: "laterCallStarted" };
// WIRE's card facts count every retained call of a tool, which can include hidden interactions. While any card
// is hidden, those history counts (and the card sentences that state them) are withheld for every failure, so
// which tools hidden activity used can't be told apart; the request's own counts stay.
function visibleFacts(facts, hiding) {
    if (!facts) return null;
    // The size WIRE gives with its sentences is for fitting them, never sent.
    const sized = facts.shown?.failures && { shown: { ...facts.shown, failures: facts.shown.failures.map(({ uncounted, ...item }) => ({ ...item, ...(Number.isSafeInteger(uncounted) && { [UNCOUNTED]: uncounted }) })) } };
    // The finished line already says when every later result is known, so only an unknown one is sent as a value.
    if (!hiding) return !facts.failures ? facts : { ...facts, ...sized, failures: facts.failures.map(({ firstMatches, ...entry }) => {
        if (!entry.laterInChat) return entry;
        const given = Object.entries(entry.laterInChat).filter(([name, value]) => name !== "unknownResults" || value !== false);
        return { ...entry, laterInChat: Object.fromEntries(given.map(([name, value]) => [OLDER_LATER[name] ?? name, value])) };
    }) };
    const failures = (facts.failures ?? []).map(({ laterOperationUnknown, firstMatches, ...entry }) => ({ ...entry, recurrence: null, laterInChat: null, arguments: null, durations: null }));
    const shown = facts.shown && { ...facts.shown, failures: (facts.shown.failures ?? []).map(item => ({ toolCallIds: item.toolCallIds, sentences: [] })) };
    return { ...facts, failures, ...(shown && { shown }),
        historyWithheld: "Some activity is hidden in WIRE, so WIRE's history counts for these tools are withheld. Use only this request's own counts." };
}
// What WIRE recorded about the period's tokens and prompt sizes, from the interactions with a visible call in it.
const tenths = value => value == null ? null : Math.round(value * 10) / 10;
// Membership is the one WIRE's Trends counted, so these figures sit beside its totals.
function membersOf(data, hidden, trendMembers) {
    const calls = (data.analytics?.calls ?? []).filter(row => !hidden.has(row.scenarioId));
    const ids = new Set(trendMembers?.length ? trendMembers.map(member => member.scenarioId) : calls.map(row => row.scenarioId));
    return { calls, members: (data.scenarios ?? []).filter(scenario => ids.has(scenario.scenarioId) && !hidden.has(scenario.scenarioId)) };
}
function tokensOf(population, members, origin, context) {
    if (!population?.eligible) return null;
    const metered = members.filter(scenario => Number.isSafeInteger(scenario.usage?.total));
    const sum = key => metered.every(scenario => Number.isSafeInteger(scenario.usage.tokens?.[key])) ? metered.reduce((n, scenario) => n + scenario.usage.tokens[key], 0) : null;
    // The split is given only when these interactions add up to WIRE's own total.
    const whole = population.total > 0 && metered.reduce((n, scenario) => n + scenario.usage.total, 0) === population.total;
    const [fresh, cacheRead, cacheWrite, output] = whole ? ["freshInput", "cacheRead", "cacheWrite", "output"].map(sum) : [];
    const input = [fresh, cacheRead, cacheWrite].every(Number.isSafeInteger) ? fresh + cacheRead + cacheWrite : null;
    return {
        total: population.total, interactions: population.eligible, withTokens: population.metered,
        // How many counted interactions recorded where their input came from (fresh, cache read, cache write) and their output.
        splitRecorded: metered.filter(scenario => ["freshInput", "cacheRead", "cacheWrite", "output"].every(key => Number.isSafeInteger(scenario.usage.tokens?.[key]))).length,
        ...(input != null && Number.isSafeInteger(output) && { input, output, inputParts: { fresh, cacheRead, cacheWrite },
            outputPercent: tenths(output / population.total * 100) }),
        ...(population.cacheReadShare != null && { inputFromCachePercent: tenths(population.cacheReadShare * 100) }),
        largest: [...metered].sort((a, b) => b.usage.total - a.usage.total).slice(0, 3)
            .map(scenario => ({ tokens: scenario.usage.total, ...cardTime({ context }, scenario, []), evidenceUrl: evidenceUrl(origin, scenario) })),
        scope: "Each interaction's tokens are its whole model usage (every model request in the turn that called Work IQ), not tokens Work IQ itself used.",
    };
}
function promptSizesOf(members, calls, origin, context, period) {
    const sized = members.filter(scenario => scenario.promptSize?.state === "measured" && Number.isFinite(scenario.promptSize.characters));
    const automatic = members.filter(scenario => scenario.promptSize?.state === "automatic").length;
    const coverage = { measured: sized.length, of: members.length, automatic, unmeasured: members.length - sized.length - automatic, unit: "characters" };
    if (!sized.length) return members.length ? coverage : null;
    const failed = new Set([...calls.filter(row => row.outcome === "failure").map(row => row.scenarioId),
        ...members.filter(scenario => scenario.toolCalls?.some(call => call.toolSucceeded === false)).map(scenario => scenario.scenarioId)]);
    const median = list => { const values = list.map(scenario => scenario.promptSize.characters).sort((a, b) => a - b), mid = values.length / 2;
        return values.length ? values.length % 2 ? values[Math.floor(mid)] : (values[mid - 1] + values[mid]) / 2 : null; };
    const own = scenario => calls.filter(row => row.scenarioId === scenario.scenarioId);
    const side = list => ({ interactions: list.length, medianCharacters: median(list) });
    const authorOf = scenario => ({ user: "you", agent: "agents" })[own(scenario)[0]?.promptAuthor] ?? "author not recorded";
    return {
        ...coverage,
        // Each author's median over the whole period, the same way as the halves (two middle values averaged), so the figures agree.
        byAuthor: Object.fromEntries(["you", "agents"].map(author => [author, side(sized.filter(scenario => authorOf(scenario) === author))]).filter(([, value]) => value.interactions)),
        largest: [...sized].sort((a, b) => b.promptSize.characters - a.promptSize.characters).slice(0, 5).map(scenario => ({
            characters: scenario.promptSize.characters, author: { user: "you", agent: "an agent" }[own(scenario)[0]?.promptAuthor] ?? "author not recorded",
            tools: [...new Set([...own(scenario), ...(scenario.toolCalls ?? [])].map(row => row.tool).filter(Boolean))], hadFailedCall: failed.has(scenario.scenarioId),
            ...cardTime({ context }, scenario, own(scenario)), evidenceUrl: evidenceUrl(origin, scenario) })),
        withFailedCall: side(sized.filter(scenario => failed.has(scenario.scenarioId))),
        withoutFailedCall: side(sized.filter(scenario => !failed.has(scenario.scenarioId))),
        // Whether bigger prompts failed more often: the share with a failed call above and at or below the period's median size.
        bySize: (() => { const cut = median(sized); const band = list => ({ interactions: list.length, withFailedCall: list.filter(scenario => failed.has(scenario.scenarioId)).length });
            return { splitAtCharacters: cut, larger: band(sized.filter(scenario => scenario.promptSize.characters > cut)), smaller: band(sized.filter(scenario => scenario.promptSize.characters <= cut)) }; })(),
        // Whether prompts grew or shrank: the median size in the period's first half against its second, per author.
        ...(period?.from && period?.to && (() => {
            const days = Math.round((Date.parse(`${period.to}T00:00:00Z`) - Date.parse(`${period.from}T00:00:00Z`)) / 86400000) + 1;
            if (days < 6) return {};
            const cut = shiftDay(period.from, Math.floor(days / 2));
            const dayOf = scenario => { const at = scenario.userPrompt?.sourceTimestamp ?? own(scenario)[0]?.startedAt; return at ? civilDay(new Date(at), context.timeZone) : null; };
            const half = (from, to) => { const list = sized.filter(scenario => { const day = dayOf(scenario); return day && day >= from && day <= to; });
                return { from, to, ...Object.fromEntries(["you", "agents"].map(author => [author, side(list.filter(scenario => authorOf(scenario) === author))])) }; };
            return { halves: [half(period.from, shiftDay(cut, -1)), half(cut, period.to)] };
        })()),
        scope: "Size counts the original prompt's characters, including spaces and Markdown; attachments and text the host adds aren't included. bySize compares how often prompts above and at or below the median size had a failed call: "
            + "it shows whether failures were more common among bigger prompts in this period, not that size caused them.",
    };
}
// WIRE's own note on the chats behind the selected rows (only gaps that can change them), as one line with its link.
const noteLine = (note, origin) => note?.text ? { unreadChats: `${note.text}${note.action?.href ? ` [${note.action.label ?? "Collection status"}](${origin}${note.action.href})` : ""}` } : {};
// WIRE's note when the read serves one for exactly these rows (null: nothing that changes them); otherwise the plugin's own count.
// While cards are hidden, WIRE's note could count hidden chats, so the count over visible rows is used instead.
const withUnread = (data, origin, rows, scope = {}) => {
    if (!scope.hiding && scope.note !== false && data?.analytics && "historyNote" in data.analytics) return noteLine(data.analytics.historyNote, origin);
    const line = unreadChats(data, origin, rows, scope); return line ? { unreadChats: line } : {};
};
function strip(value) {
    if (Array.isArray(value)) return value.map(strip);
    if (!value || typeof value !== "object") return value;
    return Object.fromEntries(Object.entries(value).filter(([key]) => !HIDDEN.has(key)).map(([key, item]) => [key, strip(item)]));
}

// One Trends entry, without zero counters and with percentages to one decimal.
function compactValue(value) {
    return Object.fromEntries(Object.entries(strip(value)).filter(([key, item]) => !(["missing", "also"].includes(key) && item === 0))
        .map(([key, item]) => [key, key === "percent" && typeof item === "number" ? Math.round(item * 10) / 10 : item]));
}

// A duration as a person reads it, always in seconds: "0.5 s" under a second, "11.6 s" under a minute, "1 min 16 s" beyond.
export function readableDuration(ms) {
    if (!Number.isFinite(ms)) return null;
    if (ms < 1000) return `${(ms / 1000).toFixed(ms < 100 ? 2 : 1)} s`;
    if (ms < 59950) return `${(Math.round(ms / 100) / 10).toLocaleString("en-US")} s`;
    const seconds = Math.round(ms / 1000);
    return `${Math.floor(seconds / 60)} min${seconds % 60 ? ` ${seconds % 60} s` : ""}`;
}

function groupSummary(group) {
    return {
        label: group.label, ...totals(group),
        sharePercent: group.sharePercent == null ? null : Math.round(group.sharePercent * 10) / 10,
        medianMs: group.duration?.p50Ms ?? null, p95Ms: group.duration?.p95Ms ?? null,
        ...(Number.isSafeInteger(group.duration?.sampleCount) && { timedCalls: group.duration.sampleCount }),
        ...(Number.isFinite(group.duration?.p50Ms) && { typical: readableDuration(group.duration.p50Ms), slowest5Percent: readableDuration(group.duration.p95Ms) }),
    };
}

// A capped list still has all the filtered calls and each group's member IDs, including Other.
function timedGroupSummary({ calls, totals }) {
    if (!Array.isArray(calls) || calls.length !== totals?.total) return groupSummary;
    const durations = new Map();
    for (const row of calls) {
        if (typeof row?.id !== "string" || !row.id || durations.has(row.id)) return groupSummary;
        durations.set(row.id, row.durationMs);
    }
    return group => {
        const summary = groupSummary(group);
        const { timedCalls, p95Ms } = summary, ids = group.drilldownIds;
        if (!(timedCalls > 0) || !Number.isFinite(p95Ms) || !Array.isArray(ids)
            || ids.length !== summary.calls || new Set(ids).size !== ids.length) return summary;
        let faster = 0, equal = 0, slower = 0;
        for (const id of ids) {
            if (!durations.has(id)) return summary;
            const ms = durations.get(id);
            if (!Number.isFinite(ms) || ms < 0) continue;
            if (ms < p95Ms) faster++;
            else if (ms === p95Ms) equal++;
            else slower++;
        }
        // Verify the reported nearest rank falls in the observed tie, not just that the counts add up.
        const rank = Math.ceil(timedCalls * 0.95);
        if (faster + equal + slower === timedCalls && faster < rank && rank <= faster + equal)
            summary[cutoffCounts] = { faster, equal, slower };
        return summary;
    };
}

// The group whose success rate fell most, and the one that rose most, between two compared sides, over every group WIRE counted on
// both (not only the 10 listed). A group needs calls on both sides; one counted on a single side is reported as such, never read as
// 0%. Changes are ranked on each side's exact succeeded/calls, never a rounded percentage, so equal changes are true ties: every tied
// group is counted and the first few named, in label order. Null when nothing moved that way.
const TIED_NAMED = 3;
function groupChange(a, b) {
    if (!a.everyGroup || !b.everyGroup) return { status: "unavailable", reason: "WIRE didn't return every group for both sides." };
    const usable = list => new Map(list.filter(group => group.calls > 0 && Number.isFinite(group.succeeded)).map(group => [group.label, group]));
    const [x, y] = [usable(a.everyGroup), usable(b.everyGroup)];
    const years = new Set([a.period.from, a.period.to, b.period.from, b.period.to].map(day => day.slice(0, 4))).size > 1;
    const rate = group => group.succeeded / group.calls * 100, shown = value => Math.round(value * 10) / 10;
    const sideOf = (group, side) => ({ calls: group.calls, succeeded: group.succeeded, successPercent: shown(rate(group)), from: side.period.from, to: side.period.to });
    const paired = [...y.values()].filter(group => x.has(group.label)).map(group => ({ label: group.label, change: rate(group) - rate(x.get(group.label)), a: x.get(group.label), b: group }));
    const pick = sign => {
        const moved = paired.filter(item => sign * item.change > 1e-9);
        if (!moved.length) return null;
        const most = Math.max(...moved.map(item => sign * item.change));
        const tied = moved.filter(item => Math.abs(sign * item.change - most) <= 1e-9).sort((p, q) => p.label.localeCompare(q.label, "en"));
        return { points: shown(sign * most), tied: tied.length, groups: tied.slice(0, TIED_NAMED).map(item => ({ label: item.label, a: sideOf(item.a, a), b: sideOf(item.b, b),
            line: `${item.label}: ${sign < 0 ? "down" : "up"} ${shown(most)} percentage points, from ${shown(rate(item.a))}% (${item.a.succeeded} of ${item.a.calls}) ${periodLabel(a.period.from, a.period.to, years)} `
                + `to ${shown(rate(item.b))}% (${item.b.succeeded} of ${item.b.calls}) ${periodLabel(b.period.from, b.period.to, years)}` })),
            ...(tied.length > TIED_NAMED && { moreTied: tied.length - TIED_NAMED }) };
    };
    return { status: "complete", compared: paired.length, onlyA: [...x.keys()].filter(label => !y.has(label)).length, onlyB: [...y.keys()].filter(label => !x.has(label)).length,
        largestDecline: pick(-1), largestRise: pick(1) };
}

// Only WIRE assigns calls to start and tool groups. A tool with no visible members must not be named or counted.
function visibleMessageMatches(matches, visible) {
    if (matches === undefined) return { unavailable: "WIRE didn’t provide message matches by call start." };
    if (matches === null) return { unavailable: "WIRE has no message from this call to compare." };
    const count = ids => ids && ids.filter(id => visible.has(id)).length;
    return Object.fromEntries(Object.entries(matches).map(([kind, { earlierCallsByOtherTool, earlierToolUnknown, ...byStart }]) => {
        const starts = Object.fromEntries(Object.entries(byStart).map(([key, ids]) => [key, count(ids)]));
        const calls = Object.values(starts).reduce((total, n) => total + (n ?? 0), 0);
        const other = earlierCallsByOtherTool && Object.fromEntries(Object.entries(earlierCallsByOtherTool)
            .map(([tool, ids]) => [tool, count(ids)]).filter(([, n]) => n));
        const unknown = count(earlierToolUnknown);
        return [kind, { calls, ...starts, distinctEarlierOtherTools: other && Object.keys(other).length,
            earlierCallsByOtherTool: other, ...(unknown && { earlierToolUnknown: unknown }) }];
    }));
}

// WIRE supplies the groups for this target. Only visible members can contribute a count or an example.
function visibleFailureComparison(data, calls, target, hidden) {
    if (target.outcome !== "failure") return null;
    const { targetId, groups, targetCallMessageStatus, targetReturnedEntries, meaning } = data.failureComparison ?? {};
    const rows = data.analytics.calls, unavailable = { unavailable: "WIRE didn’t provide a failure comparison for this call." };
    if (!targetId || targetId !== rows[calls.indexOf(target)].id || !targetCallMessageStatus || !Array.isArray(groups)) return unavailable;
    const visible = new Map();
    calls.forEach((call, i) => {
        if (call !== target && call.outcome === "failure" && !hidden.has(call.interactionId)) visible.set(rows[i].id, call);
    });
    const messageMatches = visibleMessageMatches(data.failureComparison.messageMatches, visible);
    const otherFailedCalls = visible.size, byField = {}, shown = [];
    for (const { evidence, rowIds, examples } of groups) {
        if (!evidence?.callMessage || !Array.isArray(rowIds)) return unavailable;
        const members = [];
        for (const id of rowIds) {
            const call = visible.get(id);
            if (visible.delete(id)) members.push(call);
        }
        if (!members.length) continue;
        for (const [field, value] of Object.entries(evidence)) {
            const counts = byField[field] ??= {};
            counts[value] = (counts[value] ?? 0) + members.length;
        }
        if (examples) shown.push({ evidence, count: members.length,
            recent: members.sort(newestFirst).slice(0, 5).map(({ interactionId, toolCallId, startedAt, started, tool, operation, failure, evidenceUrl }) =>
                ({ interactionId, toolCallId, startedAt, started, tool, operation, ...(failure?.requestId && { requestId: failure.requestId }), evidenceUrl })),
            ...(members.length > 5 && { recentLeftOut: members.length - 5 }) });
    }
    return visible.size ? unavailable : { meaning, targetCallMessageStatus, ...(targetReturnedEntries && { targetReturnedEntries }),
        otherFailedCalls, messageMatches, byField, groups: shown };
}

// WIRE's notes that change how a reader takes the numbers. Counting rules, the legacy collection and "a completed call
// isn't a correct answer" (already in every reading) are left out.
const ROUTINE = /legacy scenario|toolCallId|owned HTTP|runtime outcome|deduplicat/i;
const caveats = analytics => (analytics.warnings ?? []).map(warning => warning.message).filter(message => message && !ROUTINE.test(message));

// Text Search couldn't read matters only when nothing matched, and then as one line the user can act on: the switch that
// brings the text in, or else how much had nothing to search. By WIRE's reason code.
const SEARCH_GAPS = {
    "not-authorized": () => "Search couldn't read Copilot's replies because WIRE isn't keeping them; turn on keeping replies in WIRE's Settings to search them.",
    revoked: () => "Search couldn't read Copilot's replies because keeping them is off; turn it back on in WIRE's Settings to search them.",
};
export function searchGap(unreadable) {
    const counts = Object.entries(unreadable).reduce((all, [key, n]) => all.set(key.split(":")[0], (all.get(key.split(":")[0]) ?? 0) + n), new Map());
    const fixable = [...counts].filter(([reason]) => SEARCH_GAPS[reason]).sort((a, b) => b[1] - a[1])[0];
    if (fixable) return SEARCH_GAPS[fixable[0]](fixable[1]);
    const unmatched = counts.get("reply-unmatched");
    if (unmatched) return `${unmatched} saved ${unmatched === 1 ? "reply no longer matches its interaction" : "replies no longer match their interactions"}, so Search can't include ${unmatched === 1 ? "it" : "them"}.`;
    const rest = [...counts.values()].reduce((sum, n) => sum + n, 0);
    return rest ? `Search couldn't read ${rest} saved ${rest === 1 ? "item" : "items"}, so there may be more matches.` : null;
}

function searchProvenance(hit) {
    if (!["interaction", "context", "reply"].includes(hit.type)) return null;
    const field = hit.textMatch?.field;
    if (field === "source") return "Source label";
    if (field === "title" && hit.titleExtent === "label") return "Record label";
    if (field !== "title" && field !== "content") return "Match location unverified";
    const { author, authorBasis, activityState, completeness } = hit.coverage ?? {};
    const limit = completeness === "partial" ? " · partial text" : "";
    if (hit.type === "reply") return `Copilot reply${limit}`;
    if (activityState === "automatic") return "Automatic continuation";
    if (authorBasis === "wire-settings-action") return "Settings action";
    if (completeness === "unavailable") return "Record label";
    const kind = hit.type === "interaction" ? "Prompt" : "Follow-up";
    const sender = author === "user" ? "you sent" : author === "agent" ? "from an agent" : "(sender unverified)";
    return `${kind} ${sender}${limit}`;
}

// Older runtimes don't mark clipped titles and may end inside a word. Never cut the match itself.
const TITLE_GRAPHEMES = 120;
// The context WIRE's Search keeps on each side of a match (lib/search-text.mjs), before widening it to a whole word.
const EXCERPT_CONTEXT = 96;
const titleGraphemes = new Intl.Segmenter("und", { granularity: "grapheme" });
const WORD = /[\p{L}\p{N}\p{M}_'’-]/u;
export function wholeWordTitle(title, keep = 0, extent) {
    if (extent) return { text: extent === "prefix" && !title.endsWith("…") ? `${title}…` : title,
        end: title.length, shortened: extent === "prefix" };
    const length = [...titleGraphemes.segment(title)].length;
    // A title a few characters short of the limit was cut where WIRE dropped trailing spaces, unless it ends a sentence.
    if (length < TITLE_GRAPHEMES - 2 || (length < TITLE_GRAPHEMES && /[.!?…:;)"”]$/u.test(title))) return { text: title, end: title.length, shortened: false };
    let end = title.length;
    // At the limit, the last word may be cut: it goes, unless the match runs into it.
    if (length === TITLE_GRAPHEMES) while (end > 0 && WORD.test(title[end - 1])) end--;
    if (end < keep || end === 0) end = title.length;
    end = title.slice(0, end).replace(/[\s,;:–—-]+$/u, "").length || title.length;
    const text = title.slice(0, end);
    return { text: /[.!?…]$/u.test(text) ? text : `${text}…`, end, shortened: true };
}

// One plain line about chats WIRE couldn't read in full, only when that gap can change this answer: scoped to the chats
// behind the answer's activity, or, when none of those was affected, the chats WIRE couldn't read at all that were active in
// the question's period (a chat's span from creation to last update overlaps it) or whose dates WIRE doesn't know. A chat
// dated outside the period can't change the answer. Nothing when every chat that could matter was read in full.
// A WIRE that marks each chat's readGap decides which gaps can change the numbers, and its wording is used.
function unreadChats(data, origin, rows, { ranges = [], timeZone } = {}) {
    const chats = (data?.sessions ?? []).filter(chat => chat.eligible);
    const marked = chats.some(chat => "readGap" in chat);
    const affected = new Map(chats.filter(chat => marked ? chat.readGap != null : chat.unavailable || chat.reasons?.length).map(chat => [chat.sessionId, chat]));
    if (!affected.size) return null;
    const active = new Set(rows.map(row => row.sourceSessionId).filter(Boolean));
    const touched = [...active].filter(id => affected.has(id)).length;
    const unread = [...affected.values()].filter(chat => (marked ? chat.readGap === "unreadable" : chat.unavailable) && !active.has(chat.sessionId));
    const day = iso => typeof iso === "string" && !Number.isNaN(Date.parse(iso)) ? civilDay(new Date(iso), timeZone) : null;
    const spans = unread.map(chat => [day(chat.createdAt), day(chat.updatedAt)]);
    const undated = spans.filter(([start, end]) => !start && !end).length;
    const inPeriod = !ranges.length ? spans.length - undated : spans.filter(([start, end]) => (start || end)
        && ranges.some(range => (start ?? end) <= (range.to ?? "9999-12-31") && (end ?? start) >= (range.from ?? "0000-01-01"))).length;
    const where = `[Collection status](${origin}${views.collection()}?setting=issues) shows which and why`;
    const chatsWord = count => `${count} saved ${count === 1 ? "chat" : "chats"}`;
    if (marked) {
        const see = `[See which chats and why](${origin}${views.collection()}?setting=issues)`;
        if (touched) return `${touched} of the ${active.size} chats behind these numbers ${touched === 1 ? "wasn't" : "weren't"} fully read, so these counts may be low. ${see}`;
        const missing = inPeriod + undated;
        return missing ? `WIRE couldn't read ${chatsWord(missing)} at all, so any activity in ${missing === 1 ? "it" : "them"} is missing here. ${see}` : null;
    }
    if (touched) return `${touched} of the ${active.size} chats behind these numbers ${touched === 1 ? "wasn't" : "weren't"} fully read, so their counts may be low; ${where}.`;
    if (inPeriod) return `WIRE couldn't read ${chatsWord(inPeriod)}${ranges.length ? " active in this period" : ""}${undated ? `, or ${undated} more whose dates are unknown,` : ""} at all; ${where}.`;
    const days = ranges.reduce((most, range) => Math.max(most, range.from && range.to ? (Date.parse(`${range.to}T00:00:00Z`) - Date.parse(`${range.from}T00:00:00Z`)) / 86400000 + 1 : 7), 0);
    if (undated && ranges.length && days < 7) return null;
    if (undated) return `WIRE couldn't read ${undated} of your ${chats.length.toLocaleString("en-US")} saved chats at all, and ${undated === 1 ? "its dates are" : "their dates are"} unknown; ${where}.`;
    return null;
}

// A result the agent can read whole: the app spills anything over about 20 KB to a file the agent can't open. The guidance
// added around a failure list (reading, layout, phrases, chart block) takes about 4 KB, and the phrases and chart repeat the groups.
const RESULT_BUDGET = 14 * 1024, GUIDE_FIRST = 9.75 * 1024, GUIDANCE_ROOM = 5.5 * 1024;
const EVAL_RESULT_BUDGET = 7400;
// How long one request to WIRE may take before the agent is told WIRE didn't answer in time.
export const READ_WAIT_MS = 90000;
const fitted = summary => { let rows = 5, out = summary(rows); while (rows > 3 && Buffer.byteLength(JSON.stringify(out)) > EVAL_RESULT_BUDGET) out = summary(--rows); return out; };

// Each group's kind of failure as WIRE classified it on the card (for example "delivery": Copilot couldn't deliver the call,
// so Work IQ never ran it) and one example's evidence link. The meanings of the kinds present are listed once.
function kindsOf(groups, data, origin, full = 10, { hiding = false, moved = full } = {}) {
    // Each card's failure facts by the exact call (request and call ID): a call ID another request reuses never borrows its card.
    const ref = (scenarioId, id) => `${scenarioId}\n${id}`;
    const facts = new Map(), cards = new Map();
    for (const scenario of data?.scenarios ?? []) for (const entry of scenario.failureFacts?.failures ?? []) for (const id of entry.toolCallIds ?? []) {
        facts.set(ref(scenario.scenarioId, id), entry); cards.set(ref(scenario.scenarioId, id), scenario);
    }
    const sentencesOf = key => (cards.get(key)?.failureFacts?.shown?.failures ?? []).find(item => item.toolCallIds?.includes(key.slice(key.indexOf("\n") + 1)))?.sentences;
    // WIRE's card sentences about the rest of that request ("Both other workiq-retrieve calls in this request completed."), so an
    // answer about one failure says whether the request's other calls worked.
    const whole = new Set(groups.flatMap(group => (group.members ?? []).map(call => call.interactionId))).size === 1, few = whole || groups.length <= 3;
    const inRequestOf = key => !few ? null : sentencesOf(key)?.filter(sentence => /\bin this request\b/.test(sentence) && !/WIRE kept/.test(sentence)).join(" ") || null;
    const meanings = {};
    const named = groups.map(({ callIds: _callIds, members = [], requestBrief: _brief, ...group }) => {
        const key = members.map(call => ref(call.interactionId, call.toolCallId)).find(item => facts.has(item));
        const entry = key ? facts.get(key) : null;
        for (const call of members) {
            const fact = facts.get(ref(call.interactionId, call.toolCallId));
            if (fact?.kind && fact.limit) meanings[fact.kind] ??= fact.limit;
        }
        // A group from one request also carries that request's share of calls that completed, its card and its link. A group from
        // several requests never carries one request's sentences or card.
        const single = members.length && new Set(members.map(call => call.interactionId)).size === 1;
        const oneRequest = single && key && few;
        const history = oneRequest && !hiding ? historyOf(cards.get(key).failureFacts, members.map(call => call.toolCallId)) : null;
        const inRequest = single ? (oneRequest ? withCompletion(cards.get(key).failureFacts, inRequestOf(key)) : inRequestOf(key)) : null;
        const link = single && (members[0].evidenceUrl ?? evidenceUrl(origin, cards.get(key)));
        return { ...group, [ADVICE]: groupAdvice(members), ...(entry?.kind && { kind: entry.kind }), ...(inRequest && { inRequest }), ...(history && { history }), ...(link && { evidenceUrl: link }), [entryNote]: entryNoteOf(group, members) };
    });
    // The largest groups in full (`full` of them); every other group in brief, so no group (or its kind) is ever dropped. A group in
    // brief keeps everything an answer gives for it (its kind, recorded error whole, codes, what wasn't recorded and its link); one
    // result holds as many as fit, and findFailures pages the rest, so a busy period never leaves a group bare.
    const brief = named.slice(full).map(({ tool, operation, kind, kindTitle, copilotFailure, count, when, timing, models, modelSplit, message, summary, codes, noMessage = "no message recorded", httpStatus, returnedStatuses, requestId, requestIds, request: whole, requestAgain, evidenceUrl: link, inRequest, history, [entryNote]: note, [WORDS]: words, [MORE]: more, [SILENT]: silent, [ADVICE]: advice, [REASON_CODES]: reasonCodes }, i, _all, request = full + i < moved ? whole : groups[full + i].requestBrief ?? whole) => ({
        [WORDS]: words, [MORE]: more, [SILENT]: silent, [ADVICE]: advice, [REASON_CODES]: reasonCodes, tool, ...(operation && { operation }), ...(kind && { kind }), ...(kindTitle && { kindTitle }), ...(copilotFailure && { copilotFailure }), count, ...(when && { when }), ...(timing && { timing }), ...(!request && models?.length && { models }),
        recorded: message ?? summary ?? (codes?.length ? `code ${codes.join(", ")}; ${noMessage}` : noMessage), ...(message && { messageRecorded: true }), ...(codes?.length && { codes }),
        ...(httpStatus != null && { httpStatus }), ...(returnedStatuses?.length && { returnedStatuses }),
        // A brief line naming only the latest request carries that request's IDs in it; the group's other IDs stay on their own cards.
        ...(request === whole && requestId && { requestId }), ...(request === whole && requestIds?.length > 1 && { requestIds }), ...(request !== whole && requestId && { requestIdElsewhere: true }), ...(modelSplit && { modelSplit }), ...(request && { request }), ...(requestAgain && { requestAgain }), ...(link && { evidenceUrl: link }), [entryNote]: note,
        // A group moved off the first page for want of room keeps what its line said there, and one request's failures all keep theirs.
        ...((whole || full + i < moved) && { ...(inRequest && { inRequest }), ...(history && { history }) }) }));
    return { groups: named.slice(0, full), ...(brief.length && { otherGroups: brief }), ...(Object.keys(meanings).length && { kinds: meanings }) };
}

// Each failure group's facts as a report's JSON carries them, so a handoff never rebuilds a count, date, ID or link from a sentence.
// `recurrence` names the failure its `failed` counts, and keeps the span of WIRE's whole kept history apart from the days that failure was seen.
const FINDING_CALLS = 3;
function findingsOf(groups, data, { of, tool, service, timeZone, hiding }) {
    const ref = (scenarioId, id) => `${scenarioId}\n${id}`;
    // A call without an ID, or one whose ID another tool's call reuses, matches no facts.
    const factsOf = new Map(), kindOf = new Map((data?.analytics?.calls ?? []).filter(row => row.toolCallId).map(row => [`${ref(row.scenarioId, row.toolCallId)}\n${row.tool}`, row.failureKindTitle]));
    for (const { scenarioId, failureFacts } of data?.scenarios ?? []) for (const entry of failureFacts?.failures ?? []) for (const id of (entry.toolCallIds ?? []).filter(Boolean))
        factsOf.set(`${ref(scenarioId, id)}\n${entry.tool}`, { kind: entry.kind, from: failureFacts.retainedFrom, to: failureFacts.retainedTo, ...entry.recurrence });
    const day = iso => Number.isFinite(Date.parse(iso)) ? civilDay(new Date(iso), timeZone) : null;
    const joined = values => [...new Set(values.filter(value => value != null))].join(", ") || null;
    const last = values => values.every(Boolean) ? values.toSorted((a, b) => Date.parse(a) - Date.parse(b)).at(-1) : null;
    return groups.map((group, index) => {
        const { members } = group, starts = members.map(call => call.startedAt).filter(Boolean).sort();
        const factKey = call => `${ref(call.interactionId, call.toolCallId)}\n${call.tool}`;
        const known = members.map(call => factsOf.get(factKey(call))), seen = known[0];
        // WIRE's history counts are withheld while a card is hidden, and one group never takes counts its calls don't share.
        const failure = kindOf.get(factKey(members[0])) ?? group.kindTitle ?? null;
        const recurrence = !hiding && seen?.toolCalls && known.every(item => JSON.stringify(item) === JSON.stringify(seen)) ? {
            failure: seen.kind === "unknown" ? "this same recorded error" : failure ?? seen.kind,
            failed: seen.failed, of: seen.toolCalls, unit: `${group.tool} calls in WIRE's kept history, any outcome`, requests: seen.interactions, ...(seen.interactionsAtLeast && { requestsAtLeast: seen.interactionsAtLeast }),
            historyFrom: day(seen.from), historyTo: day(seen.to), firstFailure: day(seen.firstAt), lastFailure: day(seen.lastAt) } : null;
        // Several support IDs, or one that not every call has, go beside their own calls, never as the group's.
        const ids = [...new Set(members.map(call => call.failure?.requestId).filter(Boolean))], inMessage = messageStatusOf(group);
        const perCall = ids.length > 1 || ids.length === 1 && members.some(call => !call.failure?.requestId);
        return {
            id: `F${index + 1}`, kind: "failure", failure,
            affected: { tool: group.tool, operation: group.operation, service: joined(members.map(call => call.service)),
                source: joined(members.map(call => SURFACES[call.source])) },
            ...(group.request && { request: group.request }),
            recorded: { message: group.message ?? saidOf(group) ?? (!group[asBefore] && errorIn(missingText(members[0].failure?.messageStatus), members) || denial(missingText(members[0].failure?.messageStatus), members)), code: joined((group.codes ?? []).filter(code => code !== "failure")), httpStatus: group.httpStatus ?? null,
                mcpError: joined(members.map(call => call.failure?.mcpError)), ...(!perCall && { requestId: ids[0] ?? null }) },
            ...((inMessage || group.returnedStatuses?.length) && { derived: { statusInMessage: inMessage, returnedEntryStatuses: group.returnedStatuses ?? [] } }),
            counts: { failed: group.count, of, unit: `${tool ?? "Work IQ tool"} calls in this period${service ? ` (${service} only)` : ""}` },
            recurrence,
            timeRange: { firstStarted: zonedTime(starts[0], timeZone), lastStarted: zonedTime(starts.at(-1), timeZone), lastEnded: zonedTime(last(members.map(call => call.completedAt)), timeZone) },
            evidence: members.toSorted((a, b) => Boolean(b.failure?.requestId) - Boolean(a.failure?.requestId)).slice(0, FINDING_CALLS).map(call => ({ interactionId: call.interactionId, toolCallId: call.toolCallId,
                ...(members.length > 1 && { started: zonedTime(call.startedAt, timeZone) }), ...(perCall && { requestId: call.failure?.requestId ?? null }), evidenceUrl: call.evidenceUrl })),
            ...(members.length > FINDING_CALLS && { evidenceLeftOut: members.length - FINDING_CALLS }),
        };
    });
}

// The same groups with each call's own day, WIRE's kind of failure and every note WIRE gave those calls, before any are shortened or paged.
function withFacts(groups, data, timeZone, years) {
    const facts = new Map((data?.scenarios ?? []).flatMap(scenario => (scenario.failureFacts?.failures ?? []).flatMap(entry => (entry.toolCallIds ?? []).map(id => [`${scenario.scenarioId}\n${id}`, entry]))));
    return groups.map(group => { const entries = group.members.map(call => facts.get(`${call.interactionId}\n${call.toolCallId}`)), kind = entries.find(entry => entry?.kind)?.kind;
        const days = group.members.map(call => call.startedAt ? civilDay(new Date(call.startedAt), timeZone) : null), dated = years || new Set(days.filter(Boolean).map(day => day.slice(0, 4))).size > 1;
        return { ...group, [ADVICE]: groupAdvice(group.members),
            members: group.members.map((call, i) => ({ ...call, day: dayLabel(days[i], dated) })), ...(kind && { kind }), limits: [...new Set(entries.map(entry => entry?.limit ?? null))] }; });
}

function groupFailures(calls, timeZone = "UTC", { years = false } = {}) {
    const groups = new Map(), elsewhere = failure => failure && !failure.message ? (failure[WORDS] ?? []).filter(word => word.text && !word.entry) : [];
    for (const call of calls) {
        // A display group shares each of these fields, including the signal and why message text is missing.
        const key = JSON.stringify([call.tool, call.operation, call.failure?.signal, call.failure?.message, !call.failure?.message && missingText(call.failure?.messageStatus), call[KIND], call.failureTitle, call.failure?.mcpError, call.httpStatus,
            call.failure?.codes, call.failure?.returnedStatuses?.toSorted((a, b) => a - b), elsewhere(call.failure)]);
        const group = groups.get(key) ?? { tool: call.tool, operation: call.operation,
            ...(call.failure?.signal && { signal: call.failure.signal }), codes: call.failure?.codes ?? [], ...(call.failure?.summary && { summary: call.failure.summary }),
            message: call.failure?.message ?? null, ...(call.failure && !call.failure.message && !elsewhere(call.failure).length && { noMessage: missingText(call.failure.messageStatus) }), models: [],
            ...(call.failureTitle && { kindTitle: call.failureTitle }), count: 0, earliest: null, latest: null, callIds: [], members: [] };
        // Every distinct status and Work IQ request ID the group's calls recorded; absent (never null) when none did.
        if (group.httpStatus == null && call.httpStatus != null) group.httpStatus = call.httpStatus;
        if (call.failure?.requestId && !(group.requestIds ??= []).includes(call.failure.requestId)) group.requestIds.push(call.failure.requestId);
        if (group.requestIds?.length) group.requestId = group.requestIds[0];
        for (const status of call.failure?.returnedStatuses ?? []) if (!(group.returnedStatuses ??= []).includes(status)) group.returnedStatuses.push(status);
        // The group's exact calls (request and call ID), so nothing about the group is ever looked up by a call ID alone.
        if (call.toolCallId) group.callIds.push(call.toolCallId);
        group.members.push(call);
        group.count += 1;
        if (call.model && !group.models.includes(call.model)) group.models.push(call.model);
        // Each model's own calls in the group, so a group behind several models says which model was behind which failure.
        if (call.model) { const own = (group.byModel ??= new Map()).get(call.model) ?? { count: 0, starts: [] }; own.count++; if (call.startedAt) own.starts.push(call.startedAt); group.byModel.set(call.model, own); }
        (group.each ??= []).push({ at: call.startedAt ?? "", started: call.started, ended: call.ended, model: call.model ?? "model not recorded", link: call.evidenceUrl ?? null });
        (group.copilot ??= []).push(call.copilotFacts?.plain?.copilotFailure ?? null);
        if (call.startedAt && (!group.latest || call.startedAt > group.latest)) group.latest = call.startedAt;
        if (call.startedAt && (!group.earliest || call.startedAt < group.earliest)) group.earliest = call.startedAt;
        groups.set(key, group);
    }
    // The days each group's failures fall on, on WIRE's clock, as an answer can quote them: with their years in a period of a
    // year or more (`years`), or when the first and last fall in different years.
    const day = iso => civilDay(new Date(iso), timeZone);
    const days = (first, last) => first === last ? dayLabel(first, years) : spanEnds(first, last, years).join("–");
    return [...groups.values()].sort((a, b) => b.count - a.count)
        .map(({ earliest, models, requestIds, byModel, each = [], copilot = [], ...group }) => ({ ...group, ...(group.noMessage && { noMessage: denial(group.noMessage, group.members) }), ...(group.summary && { summary: summaryOf(group.summary, group.members) }), ...groupWords(group.members), [ADVICE]: groupAdvice(group.members), [REASON_CODES]: [...new Set(group.members.flatMap(call => call[REASON_CODES] ?? []))], ...(models.length && { models }), ...(requestIds?.length > 1 && { requestIds }),
            // Copilot's own record of the failure, in WIRE's words, beside WIRE's reading: only when every call in the group says the same.
            ...(copilot[0] && copilot.every(text => text === copilot[0]) && { copilotFailure: copilot[0] }),
            // Behind several models: each failure with its own time, model and card, so every failure is attributed to its model.
            ...(byModel?.size > 1 && { modelSplit: each.sort((p, q) => p.at.localeCompare(q.at)).slice(0, 8)
                .map(call => `${callTiming(call)}: ${call.model}${call.link ? ` [Open in WIRE](${call.link})` : ""}`).join("; ")
                + (each.length > 8 ? `; ${each.length - 8} more on the cards in WIRE` : "") }), ...(group.latest && { when: days(day(earliest), day(group.latest)) }),
            ...(!(byModel?.size > 1) && each.length <= 4 && { timing: callTimings(each.sort((p, q) => p.at.localeCompare(q.at))).join("; ") }) }));
}

// Archived or deleted chats count only while their Settings switch is on in WIRE; say so, so an answer matches WIRE's own view.
// WIRE's series runs from the first to the last bucket that had calls; an answer's series runs over the whole period asked,
// each missing bucket a 0, so a chart never stops early (weeks start Monday, as in WIRE).
function wholeTimeline(points, bucket, period) {
    if (!DAY.test(period?.from ?? "") || !DAY.test(period?.to ?? "") || !["day", "week", "month"].includes(bucket)) return points;
    const startOf = day => bucket === "day" ? day : bucket === "week" ? shiftDay(day, -((new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7)) : `${day.slice(0, 8)}01`;
    const next = day => bucket === "day" ? shiftDay(day, 1) : bucket === "week" ? shiftDay(day, 7) : (() => { const d = new Date(`${day}T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() + 1, 1); return d.toISOString().slice(0, 10); })();
    const byStart = new Map(points.filter(point => DAY.test(point.date ?? point.from ?? "")).map(point => [startOf(point.date ?? point.from), point]));
    const filled = [];
    for (let start = startOf(period.from); start <= period.to && filled.length < 400; start = next(start)) {
        const end = shiftDay(next(start), -1);
        filled.push(byStart.get(start) ?? { from: start < period.from ? period.from : start, to: end > period.to ? period.to : end, total: 0, success: 0, failure: 0, unknown: 0, partial: 0, transport: 0 });
    }
    return filled.length ? filled : points;
}
function chatsCounted(data) {
    const on = ["archived", "deleted"].filter(state => data?.chatVisibility?.[state] === true);
    return on.length ? `Includes ${on.join(" and ")} chats, because Include ${on.join(" chats and Include ")} chats ${on.length > 1 ? "are" : "is"} on in WIRE's Settings, as in WIRE's own views. Say so in the answer.` : null;
}

export function createWireEvidence({ findWire, fetchImpl = fetch, timeContext = localTimeContext, now = () => new Date(), readWaitMs = READ_WAIT_MS,
    hiddenCards = () => ({ refs: new Set(), unknown: false }), evalDirectory = () => path.join(os.homedir(), "Documents", "WIRE eval cases"), readChat }) {
    // Everything read from outside goes through these four, `post` and `withNames`, so an answer laid out again reads nothing new.
    [findWire, timeContext, now, hiddenCards] = [findWire, timeContext, now, hiddenCards].map(kept);
    // Interactions the user hid in WIRE, by id (and their report aliases), using WIRE's own rule:
    // a card is hidden when its visibility reference is hidden, or every card when WIRE couldn't read
    // its hidden cards. Hidden interactions are never listed, read or quoted, and while any card is hidden
    // every count the agent gets covers visible activity only.
    function hiddenIds(data, { refs, unknown } = hiddenCards()) {
        const ids = new Set();
        if (!unknown && !refs.size) return ids;
        for (const scenario of data?.scenarios ?? []) {
            if (CARD_REF.test(scenario.cardVisibilityRef ?? "") && (unknown || refs.has(scenario.cardVisibilityRef))) ids.add(scenario.scenarioId);
        }
        for (const request of data?.exportCatalog?.requests ?? []) {
            if (ids.has(request.scenarioId)) for (const alias of request.aliases ?? []) ids.add(alias);
        }
        return ids;
    }
    const anyHidden = () => { const { refs, unknown } = hiddenCards(); return unknown || refs.size > 0; };
    const hiddenKey = ({ refs, unknown }) => JSON.stringify([unknown, [...refs].sort()]);
    // A message on a visible card may also be the prompt or a later message of a hidden card.
    function visibleMessages(data, scenario) {
        if (!anyHidden()) return () => true;
        const hidden = hiddenIds(data);
        const events = new Set(), chat = chatOf(scenario);
        for (const other of data.scenarios) {
            if (!hidden.has(other.scenarioId)) continue;
            const otherChat = chatOf(other);
            if (chat && otherChat && chat !== otherChat) continue;
            for (const message of [other.userPrompt, ...(other.followUpPrompts ?? [])]) {
                if (message?.sourceEventId) events.add(message.sourceEventId);
            }
        }
        return message => Boolean(chat && message?.sourceEventId && !events.has(message.sourceEventId));
    }
    // The standalone plugin can't import web/request-context.mjs. Match its select/sameMessage
    // boundary only for a permitted, visible later message. Use the host's own sender reading.
    function laterSender(data, scenario, message) {
        const own = message.senderReading, id = message.sourceEventId;
        const disputed = item => item.capture?.conflict || item.capture?.reason === "ambiguous-link" || item.requestRelation === "conflicting";
        if (message.authorship !== undefined || message.provenance !== "recorded-user-message-origin-unverified"
            || typeof scenario.sourceSessionId !== "string" || !scenario.sourceSessionId || !scenario.chatOrigin || !chatOrigin(scenario)
            || typeof id !== "string" || !id
            || message.status !== "full" || typeof message.text !== "string" || disputed(message)
            || typeof message.sourceTimestamp !== "string" || !Number.isFinite(Date.parse(message.sourceTimestamp))
            || scenario.followUpPrompts.some(item => item !== message && item.sourceEventId === id)) return own;

        let match;
        for (const other of data.scenarios) {
            if (other.scenarioId === scenario.scenarioId || other.sourceSessionId !== scenario.sourceSessionId
                || other.sourceHost !== scenario.sourceHost || other.chatOrigin !== scenario.chatOrigin
                || (other.sourceOrigin ?? "app") !== (scenario.sourceOrigin ?? "app")) continue;
            for (const copy of [other.userPrompt, ...(other.followUpPrompts ?? [])]) {
                if (copy?.sourceEventId !== id) continue;
                if (match || copy.status !== "full" || copy.text !== message.text || copy.sourceTimestamp !== message.sourceTimestamp
                    || disputed(copy) || !copy.authorship) return own;
                const reading = copy === other.userPrompt ? other.promptSender : copy.senderReading;
                if (!(reading?.sender === "Human" && copy.authorship.actor === "user"
                    || reading?.sender === "Agent" && copy.authorship.actor === "agent")) return own;
                match = reading;
            }
        }
        return match ?? own;
    }
    // One read of a period for eval patterns. Pattern ids depend only on the period, so a save can find them again.
    async function evalRead({ days, from, to, repeatTimes = false, compareRepeats = false }) {
        const context = timeContext();
        const period = periodFilters({ days: days ?? 30, from, to }, { now: now(), timeZone: context.timeZone });
        const today = civilDay(now(), context.timeZone);
        const cards = compareRepeats ? hiddenCards() : null, visibility = cards && hiddenKey(cards);
        const repeatScope = cards && !cards.unknown
            ? { through: period.to < today ? today : period.to ?? null, hidden: [...cards.refs].sort() } : undefined;
        const snapshot = await read(period, undefined, repeatScope);
        // A past period's failed calls can be tried again after it ends: read on through today for that alone.
        const later = period.to && period.to < today ? await read({ from: shiftDay(period.to, 1), to: today }) : null;
        const current = hiddenCards();
        if (compareRepeats && (!repeatScope || visibility !== hiddenKey(current)))
            throw new WireToolError("visibility_changed", "WIRE couldn't confirm which calls are visible. Ask again.");
        const matches = snapshot.data.firstMatches;
        const checked = repeatScope && matches?.version === 1 && matches.through === repeatScope.through
            && matches.from === period.from && matches.to === period.to && matches.timeZone === snapshot.context.timeZone
            && JSON.stringify(matches.hidden) === JSON.stringify(repeatScope.hidden) && Array.isArray(matches.matches)
            && Number.isSafeInteger(matches.revision) && matches.revision === snapshot.data.revision && matches.revision === snapshot.data.analytics?.revision
            && (!later || later.origin === snapshot.origin && later.data.boardId === snapshot.data.boardId && later.data.revision === matches.revision
                && later.data.analytics?.revision === matches.revision && later.context.timeZone === snapshot.context.timeZone);
        const byId = checked && Array.isArray(matches.unresolved) && Map.groupBy([...matches.matches, ...matches.unresolved], item => item?.id);
        const comparison = compareRepeats ? row => {
            const given = row?.id && byId && byId.get(row.id);
            const match = given?.length === 1 && given[0];
            return match && match.scenarioId === row.scenarioId && match.startedAt === row.startedAt ? match : null;
        } : undefined;
        const topics = { comparison, repeatTimes, repeatYears: repeatTimes && period.from?.slice(0, 4) !== today.slice(0, 4) };
        const analysis = evalAnalysis({ snapshot: snapshot.data, calls: calls(snapshot, null, topics), hidden: hiddenIds(snapshot.data, current),
            comparison,
            ...(later && { after: { snapshot: later.data, calls: calls(later, null, topics), hidden: hiddenIds(later.data, current), through: today } }),
            timeZone: snapshot.context.timeZone, locale: snapshot.context.locale, duration: readableDuration, years: yearLong(period.from, period.to),
            // Each named failure's request line, without its time (the evidence link carries it).
            request: (call, options) => {
                const scenario = snapshot.data.scenarios?.find(item => item.scenarioId === call.interactionId);
                const row = (snapshot.data.analytics?.calls ?? []).find(item => item.scenarioId === call.interactionId && item.toolCallId === call.toolCallId);
                return scenario ? requestOf(scenario, row, null, { ...options, names: snapshot.data.modelNames }) : null;
            } });
        return { snapshot, analysis, period };
    }
    // What limited a short window's own count. The wider read shown beside it can have other gaps, and cards can be hidden or restored in between.
    const limitsOf = result => ({ ...(result.unreadChats && { unreadChats: true }), ...(result.hidden && { visible: true }) });
    // A short calendar period the user named ("this week" on a Monday, "today") with almost no calls is answered with WIRE's
    // last 7 days in full, as the other reading of their words; `asked` keeps what the named period had, for the reading line.
    async function nearEmpty(input, result, again) {
        const named = result?.period;
        if (input.relative !== true || input.days !== undefined || input.groupBy === "model" || input.linkOnly || input.dimension || !named?.from || !named?.to) return result;
        if ((Date.parse(named.to) - Date.parse(named.from)) / 86400000 >= 6) return result;
        // Calls the named period had: WIRE's totals, a split trend's series, or the visible-only daily counts.
        const count = value => value?.totals?.calls ?? value?.visibleOnly?.totals?.calls
            ?? (value?.series ? value.series.reduce((sum, series) => sum + (series.calls ?? 0), 0) : null)
            ?? value?.visibleOnly?.daily?.reduce((sum, day) => sum + (day.calls ?? 0), 0) ?? null;
        if (count(result) === null || count(result) > 2) return result;
        const week = periodFilters({ days: 7 }, { now: now(), timeZone: timeContext().timeZone });
        if (week.from >= named.from && week.to === named.to) return result;
        // The dates go as the period, never inside filters: Trends refuses a filter it doesn't know (422).
        const { from: _from, to: _to, ...filters } = input.filters ?? {};
        const wide = await again({ ...input, days: undefined, from: week.from, to: week.to, filters });
        if (count(wide) <= count(result)) return result;
        const failedIn = value => value?.totals?.failed ?? value?.visibleOnly?.totals?.failed
            ?? (value?.series ? value.series.reduce((sum, series) => sum + (series.points ?? []).reduce((s, point) => s + (point.failed ?? 0), 0), 0) : 0);
        const succeeded = result.totals?.succeeded ?? result.visibleOnly?.totals?.succeeded
            ?? result.series?.reduce((sum, series) => sum + series.points.reduce((n, point) => n + point.succeeded, 0), 0);
        return { ...wide, asked: { period: named, calls: count(result), ...limitsOf(result), failed: failedIn(result), succeeded, wireUrl: result.wireUrl } };
    }    // A short default window (the question named no period) with too few matching calls to answer is read again over the last 30 days:
    // the calls a question about results saved to a file needs are those saved to a file, otherwise any calls. `widened` keeps what the
    // short window had, for the reading line.
    async function widened(input, result, again, { failures = false } = {}) {
        if (!input.unnamedPeriod || result?.asked || result?.lastSevenDays || !result?.period?.from) return result;
        const matching = value => input.copilotAsked?.includes("file") ? value?.copilotFacts?.savedToFile?.count ?? null
            : failures ? value?.totals?.failed ?? null
            : value?.totals?.calls ?? value?.visibleOnly?.totals?.calls ?? (value?.series ? value.series.reduce((sum, series) => sum + (series.calls ?? 0), 0) : null);
        const had = matching(result);
        if (had === null || had >= (input.copilotAsked?.includes("file") || failures ? 1 : TOO_FEW_CALLS)) return result;
        const { from: _from, to: _to, ...filters } = input.filters ?? {};
        const wide = await again({ ...input, from: undefined, to: undefined, days: 30, filters });
        if ((matching(wide) ?? 0) <= had) return result;
        // Calls in the short window WIRE can't answer for: file details never kept or never recorded by Copilot, or no recorded result.
        const facts = result.copilotFacts, [unknown, of] = input.copilotAsked?.includes("file") ? [(facts.notKept?.count ?? 0) + (facts.notRecorded?.count ?? 0), facts.calls]
            : failures ? [result.totals.noResultRecorded ?? 0, result.totals.calls] : [0];
        return { ...wide, widened: { period: result.period, calls: had, ...(!had && unknown > 0 && { unknown: { count: unknown, of } }), ...limitsOf(result), unit: input.copilotAsked?.includes("file") ? "calls whose result was saved to a file" : failures ? "failed Work IQ tool calls" : result.layer && result.layer !== "tool" && result.countUnit || "Work IQ tool calls" } };
    }
    // Why the counted calls that failed did so: each group's recorded error, when and evidence link, so an answer that reports
    // failed calls (usage by service, say) can always say why, not only how many.
    function whyFailed(data, session, hidden, filters, versions = false, input = {}) {
        const snapshot = { data, context: session.context, origin: session.origin };
        const failed = calls(snapshot).filter(call => call.outcome === "failure" && !hidden.has(call.interactionId)).sort(newestFirst);
        if (!failed.length) return {};
        // A usage answer names why its failures happened: the largest groups (up to seven) in full, each with what was asked (who
        // wrote it, the model and the chat), the rest in brief with the same facts, then WIRE's list of them all.
        const own = groupFailures(failed, session.context.timeZone, { years: yearLong(filters?.from, filters?.to) });
        const { groups, otherGroups } = kindsOf(requestsOnce(snapshot, own, false, versions), data, session.origin, 7, { hiding: anyHidden() });
        const named = failuresByReason("wire_query", input, withFacts(own, data, session.context.timeZone, yearLong(filters?.from, filters?.to)), { room: 6 * 1024, ...(input.byService && { serviceName: id => data.analytics?.serviceReadings?.[id]?.label ?? id ?? "service not recorded" }), versionOf: call => setupOf((data.scenarios ?? []).find(item => item.scenarioId === call.interactionId)?.chatSetup)?.version ?? "not recorded" });
        // Smaller groups in brief while they fit (a usage answer stays short); any left are counted with WIRE's link to them all.
        let room = 1024;
        const brief = (otherGroups ?? []).filter(group => (room -= JSON.stringify(group).length + 160) >= 0);
        const unlisted = (otherGroups ?? []).filter(group => !brief.includes(group)), left = unlisted.length;
        return { failures: { groups: groups.map(({ latest, ...group }) => group), ...(brief.length && { otherGroups: brief }), ...(left && { moreGroups: left, ...(unlisted.some(group => group[ADVICE].repeat === "check") && { moreMayAct: true }) }), ...(named && { [reasonLines]: named }),
            wireUrl: `${session.origin}${views.analyze({ ...filters, outcomes: ["failure"] })}` } };
    }
    function refuseHidden(data, id) {
        if (hiddenIds(data).has(id)) throw new WireToolError("interaction_hidden", HIDDEN_ONE);
    }
    // A trend split into one series per value of a dimension, counted from WIRE's own call rows in one read:
    // calls, failed calls and interactions per day or week, for the busiest values plus "Other".
    const histories = snapshot => new Map((snapshot.scenarios ?? []).map(item => [item.scenarioId, item]));
    function historyKey(row, records) {
        if (row.sourceId && row.sourceId !== "github-copilot") return "Other history";
        const record = records.get(row.scenarioId);
        if (record && (Object.hasOwn(record, "chatOrigin") || row.sourceOrigin === undefined)) return chatOrigin(record) ?? "Unknown history";
        return Object.hasOwn(SURFACES, row.sourceOrigin) ? row.sourceOrigin : "Unknown history";
    }
    const SPLITS = { tool: row => row.tool, service: serviceOf, outcome: row => row.outcome,
        operation: row => row.endpoint?.path ?? null, source: historyKey };
    // A series named the way WIRE names it to the user; the ID stays for filters.
    function seriesName(name, splitBy, analytics) {
        if (splitBy === "source" && Object.hasOwn(SURFACES, name)) return { label: SURFACES[name], source: name };
        const reading = splitBy === "service" ? analytics?.serviceReadings?.[name] : splitBy === "outcome" ? analytics?.outcomeReadings?.[name] : null;
        return reading?.label && name !== "Other" ? { label: reading.label, [splitBy === "service" ? "category" : "outcome"]: name,
            ...(reading.description && { description: reading.description }) } : { label: name };
    }
    // Classify each visible call once in the all-calls read. Equal totals from separate reads
    // do not establish membership, and an unknown origin is not a Copilot app call.
    function sourceCoverage({ period, timeZone, origins }) {
        if (!period) return { responseType: "clarification", reply: "Ask for one period before checking coverage.",
            opening: "Which dates should I use to check whether those histories cover your calls?" };
        const at = now();
        const filters = periodFilters(period, { now: at, timeZone });
        return withSession(async session => {
            if (timeZone !== session.context.timeZone || !origins.every(key => Object.hasOwn(SURFACES, key)))
                throw new WireToolError("invalid_selection", "The previous sources or time zone changed. Compare the sources again before checking coverage.");
            const snapshot = await snapshotOf(session, { filters });
            const hidden = hiddenIds(snapshot), hiding = anyHidden(), analytics = snapshot.analytics;
            const view = views.analyze(filters);
            const base = { period: { ...filters, timeZone }, ...(filters.to === civilDay(at, timeZone) && { openDay: filters.to }),
                wireView: view, wireUrl: `${session.origin}${view}`, ...withheld(hiding) };
            if (!Array.isArray(analytics?.calls) || analytics.calls.length !== analytics.totals?.total)
                return { ...base, sourceCoverage: { incomplete: true } };
            const rows = analytics.calls.filter(row => !hidden.has(row.scenarioId));
            const records = histories(snapshot);
            const counts = new Map(origins.map(key => [key, 0]));
            for (const row of rows) {
                const key = historyKey(row, records);
                counts.set(key, (counts.get(key) ?? 0) + 1);
            }
            const groups = [...counts].map(([key, calls]) => ({ label: SURFACES[key] ?? key, calls, included: origins.includes(key) }))
                .sort((a, b) => b.calls - a.calls);
            return { ...base, sourceCoverage: { calls: rows.length, groups },
                ...withUnread(snapshot, session.origin, rows, { ranges: [filters], timeZone, hiding }) };
        });
    }
    async function splitTrends({ period, filters, splitBy, bucket }) {
        if (!SPLITS[splitBy]) throw new WireToolError("invalid_split", `Split by ${Object.keys(SPLITS).join(", ")}. For prompt authors or models, use the authors or models measure.`);
        if (!["day", "week", "month"].includes(bucket)) throw new WireToolError("invalid_split", "Use a day, week or month bucket.");
        const scope = { from: period.from, to: period.to, ...(filters.tool && { tools: [filters.tool] }), ...(filters.service && { workloads: [filters.service] }),
            ...(filters.origins && { origins: filters.origins }), ...(filters.chatStates && { chatStates: filters.chatStates }) };
        return withSession(async session => {
            const snapshot = await snapshotOf(session, { filters: scope });
            const hidden = hiddenIds(snapshot);
            const rows = (snapshot.analytics?.calls ?? []).filter(row => !hidden.has(row.scenarioId) && row.startedAt);
            const civil = new Intl.DateTimeFormat("en-CA", { timeZone: session.context.timeZone, year: "numeric", month: "2-digit", day: "2-digit" });
            const bucketOf = iso => {
                const day = civil.format(new Date(iso));
                if (bucket === "day") return day;
                if (bucket === "month") return `${day.slice(0, 8)}01`;
                const weekday = new Date(`${day}T00:00:00Z`).getUTCDay();
                return shiftDay(day, -((weekday + 6) % 7));
            };
            // A point's bucket is the first day it covers inside the period, the same day its bucket is listed under: a week cut off by
            // the period's start begins on that start, not its Monday.
            const pointOf = iso => { const start = bucketOf(iso); return start < period.from ? period.from : start; };
            const records = splitBy === "source" ? histories(snapshot) : null;
            const key = row => SPLITS[splitBy](row, records) ?? "Unknown";
            const totalsByKey = rows.reduce((all, row) => all.set(key(row), (all.get(key(row)) ?? 0) + 1), new Map());
            const ranked = [...totalsByKey].sort((x, y) => y[1] - x[1]);
            // "Other" only combines two or more values; a single leftover keeps its own name.
            const failing = new Set(rows.filter(row => row.outcome === "failure").map(key));
            const kept = new Set([...ranked.slice(0, ranked.length === 9 ? 9 : 8).map(([value]) => value), ...failing]);
            const series = new Map();
            for (const row of rows) {
                const name = kept.has(key(row)) ? key(row) : "Other", at = pointOf(row.startedAt);
                const points = series.get(name) ?? new Map();
                const point = points.get(at) ?? { bucket: at, calls: 0, succeeded: 0, failed: 0, interactions: new Set() };
                point.calls++; if (row.outcome === "success") point.succeeded++; if (row.outcome === "failure") point.failed++; point.interactions.add(row.scenarioId);
                points.set(at, point); series.set(name, points);
            }
            const view = views.trends(undefined, period);
            // Every bucket in the period, oldest first, including empty ones, so a chart keeps the timeline whole.
            const today = civil.format(now());
            const buckets = new Map();
            for (let start = bucketOf(`${period.from}T12:00:00Z`); start <= period.to; start = nextBucket(start, bucket)) {
                const end = shiftDay(nextBucket(start, bucket), -1);
                buckets.set(start < period.from ? period.from : start, bucketLabel({ from: start < period.from ? period.from : start, to: end > period.to ? period.to : end,
                    full: start >= period.from && end <= period.to, today, years: yearLong(period.from, period.to) }));
            }
            return {
                period: { ...period, timeZone: session.context.timeZone }, filters, splitBy, bucket,
                countUnit: "Work IQ tool calls", ...(bucket === "week" && { weekStarts: "Monday" }),
                buckets: [...buckets.values()],
                series: [...series].map(([name, points]) => ({ ...seriesName(name, splitBy, snapshot.analytics), calls: [...points.values()].reduce((sum, point) => sum + point.calls, 0),
                    points: [...points.values()].sort((x, y) => x.bucket.localeCompare(y.bucket))
                        .map(point => ({ bucket: point.bucket, ...buckets.get(point.bucket), calls: point.calls, succeeded: point.succeeded, failed: point.failed, interactions: point.interactions.size })) }))
                    .sort((x, y) => (x.label === "Other") - (y.label === "Other") || y.calls - x.calls),
                note: "A bucket missing from a series had no calls of that kind (0). `buckets` lists every bucket in order with its chart label; a partial bucket's label says so. One interaction can appear in several series.",
                ...withUnread(snapshot, session.origin, rows, { ranges: [period], timeZone: session.context.timeZone, hiding: anyHidden() }),
                ...withheld(anyHidden()),
                wireUrl: `${session.origin}${view}`,
            };
        });
    }
    // A read can take tens of seconds when the computer is busy (several chats starting at once); giving up sooner turns a slow
    // answer into a failed step, and a repeat adds the same read again. So a request waits up to READ_WAIT_MS, and one that
    // still runs out says so in words.
    const post = kept(async (origin, path, body, capability, { waitMs = readWaitMs } = {}) => {
        const call = READ_PATHS.has(path) ? `POST ${path}` : undefined;
        let response;
        try {
            response = await fetchImpl(origin + path, {
                method: "POST", redirect: "error",
                headers: {
                    Origin: origin, "Content-Type": "application/json",
                    ...(capability ? { "X-Board-Capability": capability } : {}),
                    ...(path === "/api/session" ? { "X-Wire-Session-Protocol": "1" } : {}),
                },
                body: JSON.stringify(body),
                signal: AbortSignal.timeout(waitMs),
            });
            return { ok: response.ok, status: response.status, body: await response.json(), call };
        } catch (error) {
            // The server can refuse a request even when its explanation couldn't be read.
            if (response && !response.ok) return { ok: false, status: response.status, body: null, call };
            if (!call || (error?.name !== "TimeoutError" && error?.name !== "AbortError")) {
                if (response && call) throw Object.assign(new WireToolError("wire_invalid_response", "WIRE couldn't read the response."), { call });
                throw error;
            }
            throw Object.assign(new WireToolError("wire_slow", `WIRE didn't answer within ${waitMs / 1000} seconds.`), {
                call, recorded: "The wait ended before WIRE returned the read result.",
                next: "Your computer or WIRE is busy. Wait a minute, then ask again.",
            });
        }
    });
    function refused(result, fallback) {
        const reason = result.body?.error || fallback;
        // WIRE turns work away while it has too many open connections; that's WIRE being busy, not a broken read.
        if (result.status === 429) return Object.assign(new WireToolError("wire_busy", "WIRE is busy right now and turned this request away."), {
            call: result.call, status: 429, recorded: `${reason} (WIRE answered 429.)`,
            next: "Close WIRE tabs and panels you aren't using, wait a minute, then ask again.",
        });
        return Object.assign(new WireToolError(result.body?.code || `wire_http_${result.status}`, `${reason} (WIRE answered ${result.status}.)`),
            { status: result.status });
    }
    // Runs one read through a short-lived WIRE read session, always released.
    // A read that overlaps a collection update is refused with 409; it has no effect, so it is retried.
    async function withSession(work, attempts = 3) {
        for (let attempt = 1; ; attempt++) {
            try { return await withSessionOnce(work); }
            catch (error) {
                if (error.status !== 409 || attempt >= attempts) throw error;
                await new Promise(resolve => setTimeout(resolve, 250 * attempt));
            }
        }
    }
    async function withSessionOnce(work) {
        const wire = await findWire();
        if (!wire) throw new WireToolError("wire_unavailable", "WIRE isn't running, so its evidence can't be read.");
        const context = timeContext();
        const session = await post(wire.origin, "/api/session", {});
        if (!session.ok || !CAPABILITY.test(session.body?.capability ?? "")) throw refused(session, "WIRE didn't open a read session.");
        const capability = session.body.capability;
        const call = async (path, body, fallback) => {
            const result = await post(wire.origin, path, body, capability);
            if (!result.ok) throw refused(result, fallback);
            return result.body;
        };
        // Line-delimited event stream, read until onEvent returns true. Needs a streaming fetch.
        const stream = async (path, body, onEvent, { timeoutMs = 120000 } = {}) => {
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), timeoutMs);
            try {
                const response = await fetchImpl(wire.origin + path, { method: "POST", redirect: "error", signal: controller.signal,
                    headers: { Origin: wire.origin, "Content-Type": "application/json", "X-Board-Capability": capability }, body: JSON.stringify(body) });
                if (!response.ok || !response.body?.getReader) throw new WireToolError("search_unavailable", "WIRE Search can't be read from here.");
                const reader = response.body.getReader(), decoder = new TextDecoder();
                let buffer = "";
                for (;;) {
                    const { value, done } = await reader.read();
                    if (done) return;
                    buffer += decoder.decode(value, { stream: true });
                    let line;
                    while ((line = buffer.indexOf("\n")) >= 0) {
                        const text = buffer.slice(0, line);
                        buffer = buffer.slice(line + 1);
                        if (text.trim() && await onEvent(JSON.parse(text))) return;
                    }
                }
            } catch (error) {
                if (error.name === "AbortError") throw new WireToolError("search_timeout", "WIRE Search didn't finish within 2 minutes.");
                throw error;
            } finally {
                clearTimeout(timer);
                controller.abort();
            }
        };
        try {
            return await work({ origin: wire.origin, build: wire.build, context, call, stream });
        } finally {
            // Releasing never holds up the answer for long; an unreleased read session expires on its own.
            await post(wire.origin, "/api/session/release", {}, capability, { waitMs: 10000 }).catch(() => {});
        }
    }
    const NO_MODELS = () => new WireToolError("compare_unsupported_dimension", "This WIRE doesn't count Work IQ results per model yet.");
    // How each response model's Work IQ tool calls went, counted by WIRE (responseModels). A WIRE that doesn't count results
    // per model answers with the model rejection, so the agent falls back to usage by model.
    async function byModel({ days, from, to, filters = {}, copilotAsked, asked }) {
        const { from: _from, to: _to, ...rest } = filters;
        const period = periodFilters({ days, from: from ?? _from, to: to ?? _to }, { now: now(), timeZone: timeContext().timeZone });
        const merged = { ...rest, ...period };
        return withSession(async session => {
            const snapshot = await snapshotOf(session, { filters: merged });
            const analytics = snapshot.analytics ?? {}, counted = analytics.responseModels;
            if (!counted?.models) throw NO_MODELS();
            const hidden = hiddenIds(snapshot), hiding = anyHidden();
            const named = { "several-models": "Several models", "not-recorded": "Model not recorded", "not-verified": "Model not recorded" };
            // Each model by the name WIRE's screens use for it; its ID stays in `model` for filters.
            const nameOf = id => typeof snapshot.modelNames?.[id] === "string" && snapshot.modelNames[id].trim() ? snapshot.modelNames[id].trim() : id;
            // While cards are hidden, WIRE's per-model counts could include them, so each model is counted over visible calls.
            const groups = hiding
                ? [...(analytics.calls ?? []).filter(row => !hidden.has(row.scenarioId)).reduce((all, row) => {
                    const label = row.responseModel ? nameOf(row.responseModel) : named[row.responseModelBasis] ?? "Model not recorded";
                    return all.set(label, [...(all.get(label) ?? []), row]);
                }, new Map())].map(([label, list]) => ({ label, ...visibleTotals(list) }))
                : [...counted.models.map(model => ({ ...model, label: model.label && model.label !== model.id ? model.label : nameOf(model.id) })),
                    ...[["Several models", counted.severalModels], ["Model not recorded", counted.notRecorded]].filter(([, value]) => value?.count).map(([label, value]) => ({ ...value, label }))]
                    .map(model => ({ label: model.label, ...(model.id && { model: model.id }), calls: model.count, succeeded: model.success, failed: model.failure,
                        ...(model.unknown && { noResultRecorded: model.unknown }), ...(model.partial && { partial: model.partial }),
                        successPercent: model.successRate?.percent == null ? null : Math.round(model.successRate.percent * 10) / 10, interactions: model.interactions,
                        ...(Number.isFinite(model.duration?.p50Ms) && { durations: { typical: readableDuration(model.duration.p50Ms), slowest5Percent: readableDuration(model.duration.p95Ms) } }) }));
            const rows = (analytics.calls ?? []).filter(row => !hidden.has(row.scenarioId));
            return {
                measure: "Work IQ tool calls by response model", countUnit: "Work IQ tool calls", layer: "tool", groupBy: "model",
                period: { ...period, timeZone: session.context.timeZone }, filters: merged,
                ...(period.to === civilDay(now(), session.context.timeZone) && { openDay: period.to }),
                ...(hiding ? { visibleOnly: { basis: "visible activity only", totals: visibleTotals(rows) } } : { totals: totals(analytics.totals) }),
                groups: groups.sort((a, b) => (["Several models", "Model not recorded"].includes(a.label)) - (["Several models", "Model not recorded"].includes(b.label)) || b.calls - a.calls),
                attribution: counted.attribution ?? null,
                ...(!hiding && copilotAsked?.length === 1 && copilotAsked[0] === "version" && analytics.copilotFacts?.chats
                    && merged.outcomes?.length === 1 && merged.outcomes[0] === "failure"
                    && { copilotFacts: { chats: analytics.copilotFacts.chats }, ...whyFailed(snapshot, session, hidden, merged, true, { asked, groupBy: "model" }),
                        // The same read's calls before the failure filter: what these failures are out of. A chat with no failure can have a gap too.
                        ...(analytics.resultFacet?.scope === "before-outcome" && { [allOutcomes]: { calls: analytics.resultFacet.totals?.total, failed: analytics.resultFacet.totals?.failure,
                            gaps: Boolean(analytics.historyNote || unreadChats(snapshot, session.origin, analytics.resultFacet.rows ?? [], { ranges: [period], timeZone: session.context.timeZone, hiding })) } }) }),
                ...withUnread(snapshot, session.origin, rows, { ranges: [period], timeZone: session.context.timeZone, hiding }),
                ...withheld(hiding),
                wireView: views.analyze(merged), wireUrl: `${session.origin}${views.analyze(merged)}`,
            };
        }).catch(error => { throw error?.status === 400 ? NO_MODELS() : error; });
    }
    // WIRE names models only when its source catalog is readable, so a read during a collection update comes back with none.
    // The names WIRE gave earlier are kept and used for such a read, so one answer never mixes a model's name and its ID.
    const modelNames = new Map();
    function withNames(data) {
        if (!data || typeof data !== "object") return data;
        for (const [id, name] of Object.entries(data.modelNames ?? {})) if (typeof name === "string" && name.trim()) modelNames.set(id, name.trim());
        if (modelNames.size) data.modelNames = Object.fromEntries(modelNames);
        return data;
    }
    function snapshotOf(session, options) {
        const { filters = {}, ...rest } = options;
        return session.call("/api/snapshot", { timeContext: session.context, ...rest, filters: { scope: "all", ...filters } },
            "WIRE couldn't read your recorded activity.").then(kept(withNames));
    }
    async function read(filters = {}, compareCall, repeatScope) {
        return withSession(async session => ({ origin: session.origin, build: session.build, context: session.context,
            data: await snapshotOf(session, { filters, compareCall, repeatScope }).catch(error => {
                // Older WIRE rejects the option. Its ordinary snapshot still supports the operation comparison.
                if ((compareCall || repeatScope) && error.status === 400) return snapshotOf(session, { filters });
                throw error;
            }) }));
    }
    function calls(snapshot, scenario = null, topics = {}, promptVisible = false) {
        const evidence = index(scenario ? [scenario] : snapshot.data.scenarios);
        const { timeZone, locale } = snapshot.context ?? {};
        const clock = { timeZone, ...((topics.repeatYears || spansYears(snapshot)) && { year: "numeric" }), month: "short", day: "numeric", hour: "numeric", minute: "2-digit", second: "2-digit",
            ...((topics.failureOffsetAsked || topics.failureBoundaries) && { year: "numeric", fractionalSecondDigits: 3 }) };
        const format = new Intl.DateTimeFormat(locale, clock);
        const precise = topics.repeatTimes && new Intl.DateTimeFormat(locale, { ...clock, fractionalSecondDigits: 3 });
        const local = value => value && !Number.isNaN(Date.parse(value))
            ? (precise && Date.parse(value) % 1000 ? precise : format).format(new Date(value)) : null;
        const rows = snapshot.data.analytics?.calls ?? [];
        const names = snapshot.data.modelNames;
        const project = row => projectCall(row, evidence, snapshot.origin, local, names, topics.repeatTimes,
            row.outcome === "failure" ? topics.comparison : undefined);
        if (!scenario) return rows.map(project);
        const results = interactionResults(scenario, snapshot.data.requestActivity, topics, promptVisible, local);
        return rows.filter(row => row.scenarioId === scenario.scenarioId).map(row => ({ ...project(row), ...results(row),
            ...(topics.modelDetailsAsked && { responseModel: row.responseModel ? names?.[row.responseModel] || row.responseModel : null,
                responseModelBasis: row.responseModelBasis ?? null }) }));
    }
    // The request line for one projected call, from its interaction and WIRE's own row for that call.
    function requestFor(snapshot, call, { excerpt = true, timed = true } = {}) {
        if (!call) return null;
        const scenario = snapshot.data.scenarios?.find(item => item.scenarioId === call.interactionId);
        const row = (snapshot.data.analytics?.calls ?? []).find(item => item.scenarioId === call.interactionId && item.toolCallId === call.toolCallId);
        const when = timed && Number.isFinite(Date.parse(scenario?.userPrompt?.sourceTimestamp)) ? cardTime(snapshot, scenario, []).recorded : null;
        return scenario ? requestOf(scenario, row, when, { excerpt, names: snapshot.data.modelNames }) : null;
    }
    // The IDs Copilot shows for one interaction (its session ID and each Work IQ call's model request), read on request for that
    // interaction only. A WIRE without this read (its unknown-route answer) gives none (null); any other failure is a read that didn't
    // work this time ({ unread }), never said to be missing from this WIRE.
    async function clientIdsOf(scenarioId) {
        try { return await withSession(session => session.call("/api/interaction/client-ids", { scenarioId }, "WIRE couldn't read this request's IDs.")); }
        catch (error) { return error?.status === 404 && /^Not found\./.test(error.message ?? "") ? null : { unread: true }; }
    }
    async function workIqLog(session, origin, calls) {
        const logOf = async details => (await session.call("/api/collection/status", details ? { details: true } : {}, "WIRE couldn't read collection status.")).sources?.[origin]?.workIq ?? null;
        const log = await logOf(false);
        return log?.spanCount > log?.spans?.length && calls.some(call => workIqAt(log, call.startedAt).state === "no-longer-kept") ? logOf(true) : log;
    }
    // What an issue about one request is written from: every call with its own saved record, and nothing that names the chat or prompt
    // but the person's own line, which stays outside the issue.
    async function issueAccount(snapshot, scenario, promptVisible, callId, input) {
        const id = scenario.scenarioId, resolve = record => snapshot.data.scenarios.find(item => namesRecord(item, record))?.scenarioId;
        const choices = await issueChoices({ read: kept(readChat), callId, input, id, resolve }), run = scenario.runFactsReading?.run;
        if (!choices) return noIssue(id, "WIRE can't read this whole chat, so it can't be sure what you left out. You can ask in a new chat. Say again there what to leave out");
        const rows = (snapshot.data.analytics?.calls ?? []).filter(row => row.scenarioId === id), saved = index([scenario]).calls, own = calls(snapshot, scenario, { modelDetailsAsked: true }, promptVisible), origin = chatOrigin(scenario);
        if (!own.length) return noIssue(id, "WIRE has no Work IQ calls for this request");
        const facts = visibleFacts(scenario.failureFacts, anyHidden())?.failures ?? [], log = origin && await withSession(session => workIqLog(session, origin, own)).catch(() => null);
        const versionAt = at => { const { state, span } = workIqAt(log, at); return state === "recorded" ? span.plugins?.map(plugin => plugin.version ?? "no version recorded").join(", ") || "no Work IQ plugin in Copilot's settings" : null; };
        // The main agent's model isn't a sub-agent's. With an answer's model missing, only a call tied to its turn keeps one; the rest is said of the request.
        const partial = scenario.originalModel?.status === "partial" ? scenario.originalModel.value : null, agentOf = call => scenario.runFactsReading?.calls?.[call.toolCallId]?.agent;
        const modelOf = call => agentOf(call)?.scope === "sub-agent" || partial && call.responseModelBasis !== "turn" ? null : call.responseModel;
        const account = { timeZone: snapshot.context.timeZone, failures: facts, ending: issueEnding(run), app: SURFACES[origin] ?? "WIRE can't tell whether this was the app or the CLI",
            copilotVersion: scenario.chatSetup ? scenario.chatSetup.copilotVersion ?? "not recorded" : "none to show",
            requestModel: partial?.split(/( then |, | \()/).map(part => snapshot.data.modelNames?.[part] || part).join(""),
            calls: own.map((call, at) => ({ ...call, responseModel: modelOf(call), source: saved.get(`${id}\n${call.toolCallId}`) ?? null, pluginVersion: versionAt(call.startedAt), place: scenario.toolCalls.findIndex(item => item.toolCallId === call.toolCallId),
                paths: rows[at]?.targets?.map(target => target.path) ?? [],
                kind: facts.find(entry => entry.toolCallIds?.includes(call.toolCallId))?.kind })),
            request: promptVisible ? requestFor(snapshot, own[0] ?? { interactionId: id }) : null, link: evidenceUrl(snapshot.origin, scenario) };
        return { interactionId: id, choices, account };
    }
    async function workIqForRequest(scenario, input, own) {
        const { sdkAsked } = input;
        const selected = selectedFailureFor(input, scenario.scenarioId, own);
        const selectedFailureId = selected?.id;
        // The SDK sentence only for a question about the SDK: a plugin-version answer doesn't need it.
        const withSdk = line => sdkAsked ? { line: `${line} ${NO_SDK}`, sdk: NO_SDK } : { line };
        const origin = chatOrigin(scenario), source = SURFACES[origin];
        if (!origin) {
            const finding = "WIRE can't identify this chat's history source, so it can't match a Work IQ plugin check to this request.";
            return { source: null, state: "unknown-source", finding, ...withSdk(finding) };
        }
        const calls = (scenario.toolCalls ?? []).filter(call => call.tool?.startsWith("workiq-") && (!selectedFailureId || call.toolCallId === selectedFailureId));
        if (selected && (calls.length !== 1 || (input.bookmarkedFailure && !selected.call))) {
            const finding = `${source}: WIRE couldn't match the failed call to a unique start time, so its settings are unknown.`;
            return { source, state: "unknown-time", finding, ...withSdk(finding) };
        }
        if (!calls.some(call => Number.isFinite(Date.parse(call.startedAt)))) {
            const finding = `${source}: WIRE has no Work IQ call start time to match to a settings check.`;
            return { source, state: "unknown-time", finding, ...withSdk(finding) };
        }
        try {
            return await withSession(async session => {
                const { timeZone, locale } = session.context, zone = timeZoneName(timeZone);
                const clock = new Intl.DateTimeFormat(locale, { timeZone, year: "numeric", month: "short", day: "numeric",
                    hour: "numeric", minute: "2-digit", ...(calls.length > 1 && { second: "2-digit" }) });
                const at = value => value && !Number.isNaN(Date.parse(value))
                    ? `${clock.format(new Date(value))} ${zone}` : null;
                const log = await workIqLog(session, origin, calls);
                // The selected failure line already gives its precise start. Keep the date in the finding and closing.
                const callDate = selectedFailureId ? `${calls[0].tool}, ${dayLabel(civilDay(new Date(calls[0].startedAt), timeZone), true)}` : undefined;
                const { state, finding, line } = workIqForCalls(source, calls, log, at, callDate);
                return { source, state, finding, ...withSdk(line ?? finding) };
            });
        } catch {
            const finding = `${source}: WIRE couldn't read its Work IQ plugin record just now; ask again in a moment.`;
            return { source, state: "unread", finding, ...withSdk(finding) };
        }
    }
    // Each failure group's request, from the group's own latest call, in list order. A request several groups come from (the same
    // interaction) is named in full by the first of them; each later one keeps it in `request` for reports and names it in its line
    // (`requestAgain`) by its own words only, so a failure list gives each request's author, model and chat once. Separate requests
    // always stay whole. A group whose calls came from several requests (same tool, operation and reason) never takes one request's
    // line: it names each request, earliest first, with that request's own call times, Work IQ request IDs and card.
    function requestsOnce(snapshot, groups, overview = false, versions = false) {
        const requestLine = call => {
            const line = requestFor(snapshot, call);
            if (!versions || !line) return line;
            const scenario = snapshot.data.scenarios.find(item => item.scenarioId === call.interactionId);
            return `${line} · Copilot at chat start: ${setupOf(scenario?.chatSetup).version}`;
        };
        const named = new Map(), byTime = (a, b) => String(a.startedAt ?? "").localeCompare(String(b.startedAt ?? ""));
        const shared = new Set(), seen = new Set();
        for (const group of groups) for (const id of new Set(group.members.map(call => call.interactionId))) {
            if (seen.has(id)) shared.add(id);
            seen.add(id);
        }
        // Assign references before paging, by interaction rather than excerpt, time or reused call ID.
        const compact = overview && groups.length > 7;
        const reference = (call, request) => {
            const id = call.interactionId;
            if (!id || !request) return request;
            if (!compact) {
                const earlier = named.get(id);
                if (earlier) {
                    const scenario = snapshot.data.scenarios.find(item => item.scenarioId === id);
                    return `${requestOf(scenario, {}, null, { parts: true }).asked} · same request as the ${earlier} in this list`;
                }
                named.set(id, `${call.tool ?? "Work IQ"} call${call.started ? ` started ${call.started}` : ""}`);
                return request;
            }
            if (named.has(id)) return `same request ${named.get(id)}`;
            named.set(id, named.size + 1);
            return `${named.get(id)}: ${request}`;
        };
        return groups.map(group => {
            // The group's own calls, as groupFailures kept them: never another group's call at the same time.
            const own = [...(group.members ?? [])].sort(byTime);
            const requests = [...Map.groupBy(own, call => call.interactionId).values()];
            if (requests.length > 1) {
                // The per-call model split otherwise repeats the same times and
                // card URLs already carried by each request. Keep the split for
                // any request whose calls won't all be shown here.
                const brief = !overview && !own.some(call => shared.has(call.interactionId));
                const inlineModels = !brief && group.modelSplit;
                const lineOf = calls => {
                    const times = inlineModels ? calls.map(call => `${callTiming(call)} (${call.model ?? "model not recorded"})`)
                        : callTimings(calls);
                    const ids = [...new Set(calls.map(call => call.failure?.requestId).filter(Boolean))];
                    const link = calls.find(call => call.evidenceUrl)?.evidenceUrl;
                    const last = calls.at(-1), request = requestLine(last);
                    return `${reference(last, request) ?? "request not recorded"} · ${times.join("; ")}`
                        + `${ids.length ? ` · Work IQ request ID${ids.length > 1 ? "s" : ""} ${ids.join(", ")}` : ""}${link ? ` [Open in WIRE](${link})` : ""}`;
                };
                // A single group still has to fit a tool read. Don't point subsequent groups at an attribution we didn't send.
                const lines = [];
                let room = GUIDANCE_ROOM;
                for (const calls of requests) {
                    const id = calls[0].interactionId, previous = named.has(id);
                    const line = lineOf(calls);
                    room -= Buffer.byteLength(JSON.stringify(line));
                    if (room < 0 && lines.length) {
                        if (!previous) named.delete(id);
                        break;
                    }
                    lines.push(line);
                }
                const { timing: _timing, ...whole } = group;
                if (inlineModels) delete whole.modelSplit;
                const remaining = requests.length - lines.length;
                return { ...whole, request: `${requests.length} requests: ${lines.join("; ")}${remaining ? `; ${remaining} more on the cards in WIRE` : ""}`,
                    // The request holding the group's latest failing call, with its own times, IDs and link (never the last one to appear).
                    ...(brief && !remaining && { requestBrief: `${requests.length} requests, the one with the latest failing call: ${lines[requests.findIndex(calls => calls.includes(own.at(-1)))]}; the other ${requests.length - 1} on the cards in WIRE` }) };
            }
            // No exact call: no request, never one found by tool, operation and time.
            const latest = own.at(-1);
            const request = latest ? requestLine(latest) : null;
            if (!request) return group;
            const line = reference(latest, request);
            return compact ? { ...group, request: line } : { ...group, request, ...(line !== request && { requestAgain: line }) };
        });
    }
    function scenarioOf(snapshot, interactionId, record) {
        const scenario = snapshot.data.scenarios?.find(item => interactionId ? item.scenarioId === interactionId : namesRecord(item, record));
        // A v1 link was tied to one WIRE run, so it stops opening once WIRE restarts or updates.
        if (!scenario && !interactionId && /^interaction-bookmark-v1-/.test(record ?? "")) throw new WireToolError("interaction_not_found", "That link was made before WIRE last restarted or updated, so it no longer opens a card. Find the request by its date or tool.");
        if (!scenario || (!interactionId && !record)) throw new WireToolError("interaction_not_found", "WIRE has no recorded interaction with that reference in your current activity.");
        return scenario;
    }

    // The one visible request asked, or with a Work IQ call started, at the time a person gave. Several are offered, newest first, up to ten at a time, and none is picked.
    // Each counts once. When a call ended, another message was sent or WIRE saved the request is never its time.
    function requestAt(snapshot, { at, asked: about, include, interactionId, record, latest, previousOf }) {
        const answer = (opening, choices, reply = choices ? CHOOSE : "Post `opening` as your reply, as written, and stop. Say nothing else about any request.") => ({ question: { responseType: "clarification", reply, ...(opening && { opening }), ...(choices && { choices }) } });
        if (interactionId || record || latest || previousOf) return answer(null, null, "Nothing was read. Call wire_get_interaction again, either with `at` alone, for a time the person just gave, or with only the reference of a request they already chose. Keep `about` and `include`.");
        const time = timeAsked(at, snapshot.context.timeZone, now()), cards = hiddenCards();
        if (time.tell || time.ask || cards.unknown) return answer(time.tell ? null : time.ask ?? "WIRE couldn't check which activity is hidden, so it can't look for a request by its time.", null, time.tell);
        const { scenarios = [], analytics } = snapshot.data, hidden = hiddenIds(snapshot.data, cards), rows = Map.groupBy(analytics?.calls ?? [], row => row.scenarioId);
        const matches = scenarios.filter(item => rows.has(item.scenarioId) && !hidden.has(item.scenarioId)).flatMap(scenario => {
            const sent = eventTime(scenario.userPrompt?.sourceTimestamp), own = rows.get(scenario.scenarioId), matching = own.filter(row => time.includes(eventTime(row.startedAt)));
            // Checking one message reads every hidden card's, so only a request that can match has its message checked.
            if (!matching.length && !time.includes(sent)) return [];
            const visible = visibleMessages(snapshot.data, scenario)(scenario.userPrompt), asked = visible && sent || null, prompt = time.includes(asked) ? asked : null;
            const inOrder = calls => calls.toSorted((a, b) => (eventTime(a.startedAt) || 0) - (eventTime(b.startedAt) || 0)), started = inOrder(matching).map(row => eventTime(row.startedAt));
            // A saved time WIRE can't place isn't shown anywhere as when this was asked.
            const shown = asked ? scenario : { ...scenario, userPrompt: scenario.userPrompt && { ...scenario.userPrompt, sourceTimestamp: null } };
            return prompt || matching.length ? [{ scenario: shown, asked, prompt, started, when: prompt ?? started[0], tells: choiceOf(scenario, visible, inOrder(prompt ? own : matching)) }] : [];
        }).sort((a, b) => b.when - a.when || (a.scenario.scenarioId < b.scenario.scenarioId ? -1 : 1));
        const many = matches.length, list = createHash("sha256").update(JSON.stringify(matches.map(match => match.scenario.scenarioId))).digest("hex").slice(0, 12), skipped = time.from - 1;
        const topics = { ...(about?.length && { about }), ...(include && { include }) };
        // A page goes on with the list it came from or not at all: a request saved or hidden since would be missed, or another one taken for it.
        if (time.list && (time.list !== list || !skipped || skipped >= many))
            return [answer(time.stale, [{ label: "Start again", next: { at: time.first, ...topics } }]), answer(time.stale)].find(({ question }) => choicesFit(question));
        if (!many) return answer(time.none(gapsAt(snapshot, time)));
        const [{ scenario } = {}] = matches, replaced = { ...snapshot.data, scenarios: scenarios.map(item => item.scenarioId === scenario?.scenarioId ? scenario : item) };
        if (many === 1) return { snapshot: { ...snapshot, data: replaced }, scenario, foundBy: time.found(matches[0]) };
        const page = size => answer(time.several(many, skipped + 1, skipped + size), [
            ...matches.slice(skipped, skipped + size).map((match, index) => ({ label: `${skipped + index + 1}. ${time.choice(match)} · ${match.tells}`, evidenceUrl: evidenceUrl(snapshot.origin, match.scenario), next: { record: match.scenario.interactionBookmark, ...topics } })),
            ...(skipped + size < many ? [{ label: "None of these. Show more.", next: { at: `${time.first} from ${skipped + size + 1} of ${list}`, ...topics } }] : [])]);
        // Each choice repeats the topics and the names of the calls to include, so a page holds as many as fit.
        for (let size = Math.min(10, many - skipped); size; size--) if (choicesFit(page(size).question)) return page(size);
        return answer(time.tooLong(many));
    }
    // What to say, beside "none", of the chats WIRE hasn't fully read that may cover that time, each once. A chat it's only still reading isn't on its issues page.
    function gapsAt({ data, origin }, time) {
        const partly = chat => "readGap" in chat ? chat.readGap : chat.unavailable || chat.reasons?.length > 0, counted = list => `${list.length} ${list.length === 1 ? "chat" : "chats"}`;
        const [unread, reading] = [true, false].map(gap => (data.sessions ?? []).filter(chat => chat.eligible && Boolean(partly(chat)) === gap && (gap || chat.pending) && time.covers(eventTime(chat.createdAt), eventTime(chat.updatedAt))));
        return [unread.length && ` It hasn't fully read ${counted(unread)} that may cover that time, so a request could be missing. [See which chats and why](${origin}${views.collection()}?setting=issues)`,
            reading.length && ` WIRE is still reading ${counted(reading)}, so recent activity may not appear yet.`].filter(Boolean).join("");
    }

    const tools = {
        // The calendar week so far, Monday to today on WIRE's clock: what "this week" means before WIRE weighs the last 7 days.
        thisWeek() {
            const today = civilDay(now(), timeContext().timeZone), weekday = new Date(`${today}T00:00:00Z`).getUTCDay();
            return { from: shiftDay(today, weekday === 0 ? -6 : 1 - weekday), to: today };
        },
        async status() {
            const wire = await findWire();
            return wire ? { running: true, url: `${wire.origin}/`, build: wire.build } : { running: false };
        },

        // Failed calls over the period asked; with none in a short default window the question didn't name, the last 30 days instead.
        async findFailures(input = {}) {
            return widened(input, await this.findFailuresPeriod(input), next => this.findFailuresPeriod(next), { failures: true });
        },
        async findFailuresPeriod(input = {}, split = null) { // `split`: the same read again, with its pages already settled.
            const { days, from, to, tool, service, limit = 5, details = false, page = 1, relative = false, overviewAsked = false, reportAsked = false } = input;
            const context = timeContext();
            const instant = now();
            const period = periodFilters({ days, from, to }, { now: instant, timeZone: context.timeZone });
            const filters = { ...period, ...(tool && { tools: [tool] }), ...(service && { workloads: [service] }) };
            const snapshot = split?.snapshot ?? await read(filters);
            // One reading of what's hidden decides everything counted from this snapshot.
            const cards = hiddenCards(), hiding = cards.unknown || cards.refs.size > 0, hidden = hiddenIds(snapshot.data, cards);
            const all = calls(snapshot), visible = all.filter(call => !hidden.has(call.interactionId));
            const failed = visible.filter(call => call.outcome === "failure").sort(newestFirst);
            // Per-call details for the most recent calls, as many as fit the size budget (WIRE's agent can't read a result over
            // about 20 KB), each with its request's facts for those calls only: the card's sentences plus each failure's kind and meaning.
            const slim = ({ durationMs, method, queryFields, applicationError, failureTitle, ...call }) => ({ ...call, ...(method && { method }),
                ...(queryFields?.length && { queryFields }), ...(applicationError && { applicationError }) });
            const detailFor = count => {
                const shown = failed.slice(0, count).map(slim);
                const shownByRequest = Map.groupBy(shown, call => call.interactionId);
                const interactions = (snapshot.data.scenarios ?? []).filter(scenario => shownByRequest.has(scenario.scenarioId)).map(scenario => {
                    const own = shownByRequest.get(scenario.scenarioId);
                    const mine = entry => own.some(call => entry.toolCallIds?.includes(call.toolCallId));
                    const facts = visibleFacts(scenario.failureFacts, hiding);
                    const onlyShown = facts && { ...facts, failures: (facts.failures ?? []).filter(mine)
                        .map(({ toolCallIds, kind, limit: meaning, codes, status, message }) => ({ toolCallIds, kind, limit: meaning, ...(codes?.length && { codes }), ...(status && { status }), ...(message && { message }) })),
                        ...(facts.shown && { shown: { ...facts.shown, failures: (facts.shown.failures ?? []).filter(mine) } }) };
                    return { interactionId: scenario.scenarioId, ...cardTime(snapshot, scenario, own),
                        request: requestFor(snapshot, own[0]), failureFacts: onlyShown,
                        evidenceUrl: evidenceUrl(snapshot.origin, scenario) };
                });
                // How many calls the size budget left out is a detail of this result, not of the user's activity: every group still lists them.
                return { failures: shown, interactions };
            };
            // Every group in full or in brief, each complete: its kind, recorded error, what was asked (the request line of its latest
            // call) and its link. The largest groups come in full; the rest in brief, as many as fit this result, and the remainder on
            // further pages (`page`), so a busy period never leaves a group bare. Pages are cut the same way on every call.
            const own = groupFailures(failed, context.timeZone, { years: yearLong(period.from, period.to) });
            const listed = list => list.map((group, i) => split?.fresh?.has(i) === false ? { ...group, [asBefore]: true } : group);
            const groups = listed(requestsOnce(snapshot, own, overviewAsked && !details && !reportAsked)), seen = { snapshot, groups };
            const size = value => Buffer.byteLength(JSON.stringify(value ?? []));
            // A group's line adds its heading, share and repeat risk to its data.
            // With details (a report), fewer groups in full, so per-call details fit too.
            let grouped = kindsOf(groups, snapshot.data, snapshot.origin, details ? 3 : 7, { hiding });
            // A report's findings stand in for the groups' data, each on the same page as its group's line.
            const findings = reportAsked ? findingsOf(groups, snapshot.data, { of: visible.length, tool, service, timeZone: context.timeZone, hiding }) : null;
            // What a finding adds beside its line, which already gives a long message whole, and the request unless it points to an
            // earlier one or, in a group in brief, names only the latest of several.
            const findingCost = (at, brief = false) => size({ ...findings[at], ...(!(groups[at].requestAgain || brief && groups[at].requestBrief) && { request: undefined }),
                ...(findings[at].recorded.message?.length > 300 && { recorded: { ...findings[at].recorded, message: undefined } }) });
            const findingRoom = () => findings ? Math.max(0, grouped.groups.reduce((sum, _group, at) => sum + findingCost(at), 0) - size(grouped.groups)) : 0;
            // Groups in full reach the agent as a ready line and their counts, so they cost about twice their data; fewer when they'd crowd out the rest.
            const firstOverhead = !details && groups.length <= 7 ? GUIDANCE_ROOM : GUIDE_FIRST;
            const weight = () => size(grouped.groups) * 2 + findingRoom();
            for (let full = 6; full >= 3 && weight() > RESULT_BUDGET - firstOverhead; full--) grouped = kindsOf(groups, snapshot.data, snapshot.origin, full, { hiding });
            // A report's first page gives up more only when it would be too long to read, as with failures from many requests.
            for (let full = 2; findings && full >= 1 && weight() > 16 * 1024 - firstOverhead; full--) grouped = kindsOf(groups, snapshot.data, snapshot.origin, full, { hiding });
            const whole = grouped, moved = grouped.groups.length, full = split?.full ?? moved;
            if (full < moved) grouped = kindsOf(groups, snapshot.data, snapshot.origin, full, { hiding, moved });
            const findingAt = new Map((grouped.otherGroups ?? []).map((group, i) => [group, grouped.groups.length + i]));
            // Each tool's failed calls by WIRE's own failure reason (the card's kind, its words and every code its calls recorded), as the
            // screen's "Why calls failed" groups them: counted over the visible failed calls, in WIRE's words for each group.
            const rowOf = new Map((snapshot.data.analytics?.calls ?? []).map(row => [`${row.scenarioId}\n${row.toolCallId}`, row]));
            const served = new Map((snapshot.data.analytics?.failureReasons ?? []).map(group => [group.id, group]));
            const reasonsOf = name => {
                const own = new Map();
                for (const call of failed.filter(item => (item.tool ?? "Tool not recorded") === name)) {
                    const row = rowOf.get(`${call.interactionId}\n${call.toolCallId}`);
                    if (row?.failureReason) own.set(row.failureReason, [...(own.get(row.failureReason) ?? []), row]);
                }
                return [...own].map(([id, rows]) => {
                    const group = hiding ? null : served.get(id), titles = new Set(rows.map(row => row.failureTitle));
                    const codes = Object.entries(rows.reduce((all, row) => row.failureCode ? { ...all, [row.failureCode]: (all[row.failureCode] ?? 0) + 1 } : all, {})).sort((a, b) => b[1] - a[1]).map(([code]) => code);
                    // Calls that recorded a code, when not all did, so a listed code is never read as every call's.
                    const coded = rows.filter(row => row.failureCode).length;
                    return { title: group?.title ?? (titles.size === 1 ? rows[0].failureTitle : rows[0].failureKindTitle ?? rows[0].failureTitle), count: rows.length,
                        codes: group && group.calls === rows.length ? group.codes ?? codes : codes, ...(coded && coded < rows.length && { codedCalls: coded }) };
                }).filter(reason => reason.title).sort((a, b) => b.count - a.count || a.title.localeCompare(b.title));
            };
            const failedByTool = Object.entries(failed.reduce((all, call) => ({ ...all, [call.tool ?? "Tool not recorded"]: (all[call.tool ?? "Tool not recorded"] ?? 0) + 1 }), {}))
                .map(([tool, count]) => ({ tool, count, ...(reasonsOf(tool).length && { reasons: reasonsOf(tool) }) })).sort((a, b) => b.count - a.count || a.tool.localeCompare(b.tool));
            // Tools used in the same scope that never failed stay in the summary as empty rows, last, with how many calls they made.
            const usedOnly = Object.entries(visible.reduce((all, call) => call.tool && !failedByTool.some(item => item.tool === call.tool) ? { ...all, [call.tool]: (all[call.tool] ?? 0) + 1 } : all, {}))
                .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
            if (failed.length) failedByTool.push(...usedOnly.map(([tool, calls]) => ({ tool, count: 0, calls })));
            // The answer leads with that summary as a ready line, so the first part leaves room for it.
            // (and its main-reasons line across tools)
            const whereRoom = 2 * JSON.stringify(failedByTool.map(item => item.reasons ?? [])).length + 320;
            // What the guidance around a first part takes (reading, layout, phrases, chart, prompts and where failures came from: about
            // 9 KB), and around a later part (about 2.5 KB).
            // Listed by reason, every failure fits this one result beside its guidance and that summary, so there are no pages.
            const named = split ? null : failuresByReason("wire_find_failures", input, withFacts(own, snapshot.data, context.timeZone, yearLong(period.from, period.to)), { room: RESULT_BUDGET - GUIDANCE_ROOM - 2 * size(failedByTool), byTool: failedByTool });
            const compact = overviewAsked && !details && !findings && !named && groups.length > 7 ? overviewSizes(grouped, failed.length) : null;
            const lineSize = group => (compact?.brief.get(group) ?? size(group) + 190) + (findings ? findingCost(findingAt.get(group), true) : 0);
            const firstRoom = RESULT_BUDGET - (compact ? GUIDANCE_ROOM + compact.full : GUIDE_FIRST + 2 * size(grouped.groups)) - (details ? 4096 : 0) - whereRoom
                - findingRoom();
            const laterRoom = RESULT_BUDGET - 2.5 * 1024;
            const pages = [[]];
            let left = firstRoom;
            for (const group of grouped.otherGroups ?? []) {
                if (!named && lineSize(group) > left && (pages.at(-1).length || pages.length === 1)) { pages.push([]); left = laterRoom; }
                pages.at(-1).push(group); left -= lineSize(group);
            }
            if (split?.sizes) { const later = [...grouped.otherGroups ?? []]; pages.splice(0, pages.length, ...split.sizes.map(count => later.splice(0, count))); }
            const pageCount = pages.length, at = Math.min(Math.max(Number.isInteger(page) ? page : 1, 1), pageCount);
            const groupCount = grouped.groups.length + (grouped.otherGroups?.length ?? 0);
            // A first part's chart ranks every group, not only this part's: the busiest seven by tool and reason, the rest as Other.
            const ranked = failureTotals([...grouped.groups, ...(grouped.otherGroups ?? [])].map(group => ({ ...group, message: group.message ?? group.recorded })));
            const chartBars = ranked.length > 8 ? [...ranked.slice(0, 7), { label: "Other", count: ranked.slice(7).reduce((sum, bar) => sum + bar.count, 0) }] : ranked;
            const paging = pageCount > 1 ? { pages: { page: at, of: pageCount, groups: groupCount, ...(at < pageCount && { next: at + 1 }) }, ...(at === 1 && { chartBars }) } : {};
            // What the whole list says, so no page repeats another's.
            const allPages = pageCount > 1 && { [ALL_PAGES]: { byTool: failedByTool, groups: [...grouped.groups, ...(grouped.otherGroups ?? [])] } };
            const pageFindings = findings && [...(at === 1 ? findings.slice(0, grouped.groups.length) : []), ...pages[at - 1].map(group => findings[findingAt.get(group)])];
            grouped = at === 1 ? { ...grouped, otherGroups: pages[0] } : { groups: [], otherGroups: pages[at - 1], ...(grouped.kinds && { kinds: grouped.kinds }) };
            if (!grouped.otherGroups.length) delete grouped.otherGroups;
            const room = Math.max(1024, RESULT_BUDGET - 8 * 1024 - (details ? 1024 : 0) - 2 * size(grouped.groups) - (grouped.otherGroups ?? []).reduce((sum, group) => sum + lineSize(group), 0));
            let detail = null;
            if (split?.bare) detail = { failures: [], interactions: [] };
            else if (details && at === 1) for (let count = Math.min(Math.max(limit, 1), 100); count >= 1; count--) {
                detail = detailFor(count);
                if (JSON.stringify(detail).length <= room) break;
            }
            // Each model's failed calls (the model that answered the call's interaction), for a report that says which model was behind them.
            const byModel = Object.entries(failed.reduce((all, call) => ({ ...all, [call.model ?? "Model not recorded"]: (all[call.model ?? "Model not recorded"] ?? 0) + 1 }), {}))
                .map(([label, count]) => ({ label, count })).sort((a, b) => (a.label === "Model not recorded") - (b.label === "Model not recorded") || b.count - a.count);
            const result = {
                period: { ...period, timeZone: context.timeZone },
                ...(period.to === civilDay(instant, context.timeZone) && { openDay: period.to }),
                filters: { tool: tool ?? null, service: service ?? null },
                ...(details && at === 1 && byModel.length > 1 && { byModel }),
                // Where the failed calls came from, by tool, over every group (not only this part's), for the summary above the lines.
                ...(at === 1 && failed.length && { failedByTool }),
                // A file handed over for another, successful call does not explain this failure.
                ...(at === 1 && new Set(failed.map(call => call.interactionId)).size === 1 && copilotNotesOf(failed)
                    && { copilotNotes: copilotNotesOf(failed) }),
                // While any card is hidden, totals are counted over visible calls only, so the list can't be subtracted from them.
                totals: hiding ? visibleTotals(visible) : totals(snapshot.data.analytics?.totals),
                countUnit: snapshot.data.analytics?.unit ?? "Work IQ tool calls",
                ...grouped, ...paging, ...allPages, ...(pageFindings?.length && { reportFindings: pageFindings }),
                ...(details ? at === 1 ? detail : {}
                    : { details: "Per-call details and each request's facts are left out to keep this short; ask again with details: true (and a tool, service or date) for them." }),
                ...(chatsCounted(snapshot.data) && { chats: chatsCounted(snapshot.data) }),
                ...withUnread(snapshot.data, snapshot.origin, (snapshot.data.analytics?.calls ?? []).filter(row => !hidden.has(row.scenarioId)), { ranges: [period], timeZone: context.timeZone, hiding }),
                ...withheld(hiding),
                wireView: views.analyze({ ...filters, outcomes: ["failure"] }),
                wireUrl: `${snapshot.origin}${views.analyze({ ...filters, outcomes: ["failure"] })}`,
            };
            // A short calendar period ("this week" on a Monday, "today") with almost no calls: WIRE's figures for the last 7 days
            // too, so the answer can give the other reading of the user's words instead of only "nothing happened".
            const short = relative === true && days === undefined && period.from && period.to && (Date.parse(period.to) - Date.parse(period.from)) / 86400000 < 6;
            if (short && visible.length <= 2 && at === 1) {
                const week = periodFilters({ days: 7 }, { now: now(), timeZone: context.timeZone });
                if (week.from < period.from || week.to !== period.to) {
                    const wide = seen.wide = split?.wide ?? await read({ ...week, ...(tool && { tools: [tool] }), ...(service && { workloads: [service] }) });
                    const cardsNow = hiddenCards(), hiddenWide = hiddenIds(wide.data, cardsNow);
                    // A card hidden or restored since the first read would leave the two periods counting different activity.
                    if (hiddenKey(cardsNow) !== hiddenKey(cards)) return this.findFailuresPeriod(input);
                    const wideCalls = calls(wide).filter(call => !hiddenWide.has(call.interactionId));
                    const wideFailed = wideCalls.filter(call => call.outcome === "failure").sort(newestFirst);
                    // The other reading answered in full: each group's recorded error, when, what was asked and its evidence link.
                    const wideGroups = listed(requestsOnce(wide, groupFailures(wideFailed, context.timeZone))); if (wideGroups.length) seen.groups = wideGroups;
                    const wideGrouped = kindsOf(wideGroups, wide.data, snapshot.origin, 4, { hiding });
                    const wideFilters = { ...week, ...(tool && { tools: [tool] }), ...(service && { workloads: [service] }), outcomes: ["failure"] };
                    result.lastSevenDays = { from: week.from, to: week.to, calls: wideCalls.length, failed: wideFailed.length,
                        ...(wideCalls.length && { failedPhrase: `${Math.round(wideFailed.length / wideCalls.length * 1000) / 10}% (${wideFailed.length} of ${wideCalls.length} Work IQ tool calls) failed` }),
                        ...(wideFailed.length && { groups: wideGrouped.groups, ...(wideGrouped.otherGroups?.length && { otherGroups: wideGrouped.otherGroups }),
                        wireUrl: `${snapshot.origin}${views.analyze(wideFilters)}` }) };
                    // The report covers these seven days, so its findings are theirs.
                    // This part has no pages, so they come whole or from their own paged read, never as a first few.
                    if (findings && wideFailed.length) {
                        const own = findingsOf(wideGroups, wide.data, { of: wideCalls.length, tool, service, timeZone: context.timeZone, hiding });
                        for (const key of ["reportFindings", "pages", "chartBars"]) delete result[key];
                        if (size(own) + 2 * size([wideGrouped.groups, wideGrouped.otherGroups]) <= RESULT_BUDGET - 2.5 * 1024) result.reportFindings = own;
                        else result.reportFindingsNext = `This isn't the report yet. Call wire_find_failures with the same filters and asked, from ${week.from} to ${week.to}, for its findings. Then open the report with this result's partsReading.`;
                    }
                }
            }
            // Asked why one thing failed, and every failure found is from one request: say how that request ended.
            if (input.failureScope === "one" && at === 1 && new Set(failed.map(call => call.interactionId)).size === 1)
                result[ENDING] = endingOf(snapshot.data.scenarios?.find(item => item.scenarioId === failed[0].interactionId)?.runFactsReading?.run);
            const incident = singleFailureGroup(input, result);
            if (incident && failed.length === 1) {
                const [call] = failed;
                if (call.failureBasis) incident.failureBasis = call.failureBasis;
                const card = snapshot.data.scenarios?.find(item => item.scenarioId === call.interactionId);
                if (card && call.toolCallId) {
                    const match = selectedFailureFor({ selectedFailureId: call.toolCallId }, call.interactionId, calls(snapshot, card));
                    const entries = returnedEntries(match?.call, true);
                    if (entries) {
                        incident.entries = entries.text;
                        // Beside the entries' own errors, only the call's text is missing: that stays said.
                        if (entries.messageKept && incident.noMessage) incident.noMessage = missingText(call.failure?.messageStatus);
                        if (call.failure?.mcpError) incident.mcpError = call.failure.mcpError;
                    }
                }
            }
            // The last 7 days as the other reading are given in full.
            if (named && !result.lastSevenDays) result[reasonLines] = named;
            // Each page's finished text has to hold its returned errors: a group that doesn't fit moves on, the same way whichever page is asked for.
            if (split?.moved) result[movedOn] = split.first;
            if (split?.sizes || split?.fresh || !seen.groups.some(group => !group.message && errorIn("", group.members))) return result;
            // An answer led by an ID, code or time takes it from page 1, and the last 7 days have no pages, so nothing moves there. What WIRE gave
            // without the new notes comes first: a failure gets its own only while every error on the page still fits.
            if (input.valueAsked || result.lastSevenDays) {
                const holds = async fresh => holdsErrors(input, await this.findFailuresPeriod(input, { ...seen, fresh, bare: true })), all = [...seen.groups.keys()], given = new Set(all);
                if (!await holds(given)) { given.clear(); for (const index of all) if (!await holds(given.add(index))) given.delete(index); }
                return this.findFailuresPeriod(input, { ...seen, fresh: given });
            }
            if (named) return await holdsErrors(input, result) ? result : this.findFailuresPeriod(input, { snapshot });
            const next = { snapshot, full, sizes: pages.map(groups => groups.length), first: { groups: whole.groups, otherGroups: pages[0], chartBars: pageCount > 1 ? chartBars : undefined } }, { sizes } = next;
            for (let i = 0; i < sizes.length; i++) while (!await holdsErrors({ ...input, page: i + 1 }, await this.findFailuresPeriod({ ...input, page: i + 1 }, { ...next, bare: true }))) {
                if (sizes[i] > (i ? 1 : 0)) sizes[i]--;
                else if (!i && next.full > 1) next.full--;
                else break;
                next.moved ||= !i;
                sizes[i + 1] = (sizes[i + 1] ?? 0) + 1;
            }
            return this.findFailuresPeriod(input, next);
        },

        // What each card on screen holds, by its record reference: when it was recorded, its calls and
        // its problems. One read for all of them; never prompt text.
        async cards(records) {
            if (!records.length) return [];
            const snapshot = await read();
            const all = calls(snapshot), hidden = hiddenIds(snapshot.data);
            return records.map(record => {
                const scenario = snapshot.data.scenarios?.find(item => namesRecord(item, record));
                if (!scenario) return { record, found: false };
                if (hidden.has(scenario.scenarioId)) return { record, hidden: true };
                const own = all.filter(call => call.interactionId === scenario.scenarioId);
                const problems = own.filter(call => ["failure", "partial", "transport"].includes(call.outcome));
                return {
                    record, interactionId: scenario.scenarioId, ...cardTime(snapshot, scenario, own),
                    calls: own.length, failed: own.filter(call => call.outcome === "failure").length, problems: problems.length,
                    problemTools: [...new Set(problems.map(call => call.tool).filter(Boolean))],
                    // An earlier link continues as today's one.
                    wireView: views.request(scenario.interactionBookmark),
                };
            });
        },

        async getInteraction(input, callId) {
            const { interactionId, record, latest, previousOf, inChat, at, workIqAsked, experimentAsked, effortAsked, tokensAsked } = input;
            const recorded = await read(), timed = at === undefined ? null : requestAt(recorded, input), snapshot = timed?.snapshot ?? recorded;
            if (timed?.question) return timed.question;
            const all = snapshot.data.analytics?.calls ?? [];
            // The newest visible interaction with Work IQ calls, by the time its card shows, for "my last Work IQ request".
            const newest = () => {
                const hidden = hiddenIds(snapshot.data), withCalls = new Set(all.map(call => call.scenarioId));
                const found = (snapshot.data.scenarios ?? []).filter(item => withCalls.has(item.scenarioId) && !hidden.has(item.scenarioId))
                    .map(item => ({ item, at: cardTime(snapshot, item, all.filter(call => call.scenarioId === item.scenarioId)).recordedAt ?? "" }))
                    .sort((a, b) => b.at.localeCompare(a.at))[0]?.item;
                if (!found) throw new WireToolError("interaction_not_found", "WIRE has no visible recorded interaction with Work IQ tool calls.");
                return found;
            };
            // "And the one before that?": the visible request with Work IQ calls just before the one named, read now (so its hidden state
            // is today's), in one pass by card time then interaction ID. Hidden ones are left out before anything else is read about them,
            // without a trace. inChat keeps it to that request's own chat, by WIRE's chat identity (its source and raw chat ID, as WIRE's
            // recordOrigin and rawSessionId read them); a request without one is never taken as the same chat, or as another.
            const before = () => {
                const anchor = scenarioOf(snapshot, previousOf);
                refuseHidden(snapshot.data, anchor.scenarioId);
                const chat = chatOf(anchor);
                if (inChat && !chat) throw new WireToolError("chat_not_recorded", "WIRE didn't record which chat that request was in, so it can't find the one before it in the same chat.");
                const byInteraction = Map.groupBy(all, call => call.scenarioId), hidden = hiddenIds(snapshot.data);
                const key = item => [cardTime(snapshot, item, byInteraction.get(item.scenarioId) ?? []).recordedAt ?? "", item.scenarioId];
                const earlier = (a, b) => a[0] < b[0] || (a[0] === b[0] && a[1] < b[1]);
                const limit = key(anchor);
                let found = null;
                for (const item of snapshot.data.scenarios ?? []) {
                    if (hidden.has(item.scenarioId) || !byInteraction.has(item.scenarioId) || (inChat && chatOf(item) !== chat)) continue;
                    const at = key(item);
                    if (earlier(at, limit) && (!found || earlier(found.at, at))) found = { item, at };
                }
                if (!found) throw new WireToolError("no_earlier_request", `WIRE has no earlier visible request with Work IQ calls${inChat ? " in that chat" : ""}.`);
                const theirs = chatOf(found.item);
                return { scenario: found.item, label: { of: anchor.scenarioId, scope: inChat ? "same chat" : "all chats", sameChat: chat && theirs ? chat === theirs : null } };
            };
            const prior = previousOf ? before() : null;
            const scenario = timed?.scenario ?? prior?.scenario ?? (latest && !interactionId && !record ? newest() : scenarioOf(snapshot, interactionId, record));
            refuseHidden(snapshot.data, scenario.scenarioId);
            const promptVisible = visibleMessages(snapshot.data, scenario)(scenario.userPrompt);
            if (input.issueAsked || input.issueJsonAsked) return issueAccount(snapshot, scenario, promptVisible, callId, input);
            const id = scenario.scenarioId, cardCalls = calls(snapshot, scenario, input, promptVisible);
            // Project the same failed call into timings, identifiers and any additional requested call details.
            const selected = input.failureOffsetAsked && selectedFailureFor(input, id, cardCalls);
            const failures = input.failureOffsetAsked ? cardCalls.filter(call => call.outcome === "failure") : [];
            const matched = selected ? selected.call : failures.length === 1 ? failures[0] : null;
            const own = matched ? [matched] : cardCalls;
            // How the request ran and which agent ran (and who ended) each call, from WIRE's run reading; not kept when WIRE has none.
            const reading = scenario.runFactsReading ?? null;
            const { timeZone, locale } = snapshot.context;
            const local = iso => iso && !Number.isNaN(Date.parse(iso)) ? new Intl.DateTimeFormat(locale, { timeZone, ...(spansYears(snapshot) && { year: "numeric" }), month: "short", day: "numeric", hour: "numeric", minute: "2-digit", second: "2-digit" }).format(new Date(iso)) : null;
            const ran = own.map(call => { const facts = reading?.calls?.[call.toolCallId];
                const linked = facts?.requestEffort?.model;
                return { ...call, agent: facts?.agent?.text ?? "Agent not kept: WIRE has no record of which agent ran this call", ...(facts?.endedBy?.text && { endedBy: facts.endedBy.text }),
                    ...((input.modelDetailsAsked || effortAsked) && { linkedModel: linked ? snapshot.data.modelNames?.[linked] || linked : null }),
                    // The effort on the model request that made this call, as the reader's Call details show it; for a question about one call.
                    ...(facts?.requestEffort?.plain && { effortUsed: facts.requestEffort.plain }) }; });
            // Copilot's own one-line description of what each call was for (Settings > Privacy & saved data > Save what each Work IQ call
            // was for; on by default). Off only when the user turned it off; on but inactive while no Copilot source is connected. An older
            // WIRE without `on` was opt-in.
            const intentions = snapshot.data.toolIntentions, consent = intentions?.consent;
            const kept = consent?.active ? intentions?.calls?.[id] ?? {} : {};
            const signalFor = call => call.copilotFacts?.plain?.experimentSignal ?? "Not kept: WIRE read this call before it kept Copilot's details.";
            const sharedSignal = experimentAsked && own.length > 1 && own.every(call => signalFor(call) === signalFor(own[0]));
            const ids = await clientIdsOf(id);
            const clock = promptVisible ? cardTime(snapshot, scenario, cardCalls, input.requestContextAsked) : { recordedAt: null, recorded: null };
            if (input.idsAsked && clock.requestContext)
                clock.requestContext.chatDay = chatDayScope(scenario, ids?.sessionId, clock.requestContext, timeZone);
            const idList = (...form) => idLinesOf(ids, own, /^(?:cli-windows|cli-wsl)\.(.+)$/.exec(scenario.sourceSessionId ?? "")?.[1] ?? scenario.sourceSessionId ?? null, reading?.run, local, ...form);
            const requestCall = selected ? selected.call : own.find(call => call.outcome === "failure") ?? own[0] ?? { interactionId: id };
            return {
                interactionId: id,
                ...(prior && { previousOf: prior.label }), ...(timed && { foundBy: timed.foundBy }),
                ...clock,
                ...(input.replyAvailabilityAsked && { replyAvailability: "WIRE cannot verify whether a reply was saved or when it was sent from this card's timing record." }),
                responseTiming: finalResponseTiming(snapshot.data.assessment, id),
                timeZone: snapshot.context.timeZone,
                capturedAt: scenario.capturedAt ?? null,
                sourceHost: scenario.sourceHost ?? null,
                chatOrigin: chatOrigin(scenario),
                evidenceLayer: scenario.evidenceLayer ?? null,
                ...(scenario.coverageNote && { limit: "WIRE doesn't keep what these calls returned." }),
                promptAvailable: promptVisible && Boolean(scenario.userPrompt?.text),
                request: promptVisible && (!input.requestContextAsked || input.failureOffsetAsked)
                    ? requestFor(snapshot, requestCall, { excerpt: !input.requestContextAsked, timed: !input.failureOffsetAsked }) : null,
                failureFacts: visibleFacts(scenario.failureFacts, anyHidden()),
                // The chat's Copilot version and reasoning effort from its start record; null: WIRE didn't keep them for this interaction.
                setup: scenario.chatSetup ? setupOf(scenario.chatSetup) : null, ...(!scenario.chatSetup && { setupWords: setupOf(null) }),
                [ENDING]: endingOf(reading?.run),
                runLines: runLinesOf(reading, own, local), ...(reading?.run?.kept && reading.run.plain?.ending && { runEnding: reading.run.plain.ending }),
                calls: ran.map(call => kept[call.toolCallId]?.text ? { ...call, copilotIntention: kept[call.toolCallId].text
                    + (kept[call.toolCallId].completeness === "bounded-fragment" ? "…" : "") } : call),
                callIntentions: (consent?.active
                    ? "Each call's copilotIntention is its call description in Copilot's words. If it is missing, WIRE has no description to show for that call."
                    : consent?.on === true ? "WIRE isn't connected to a Copilot source right now, so it isn't saving call descriptions."
                    : consent?.on === false || consent?.state === "revoked" ? "The user turned off \"Save what each Work IQ call was for\" (WIRE Settings > Privacy & saved data), so WIRE has no call descriptions. Turning it back on applies to calls from then on."
                    : "WIRE isn't saving call descriptions. The user can turn on \"Save what each Work IQ call was for\" in WIRE Settings > Privacy & saved data; it applies to calls from then on.")
                    + " Call descriptions are kept in WIRE's local data on the computer running WIRE, never written into Copilot or OneDrive.",
                ...(copilotNotesOf(own) && { copilotNotes: copilotNotesOf(own) }),
                ...(workIqAsked && { workIq: await workIqForRequest(scenario, input, own) }),
                // This request's identifiers, read for it alone on every request read, so a question about which chat, request or model call
                // something belongs to can be answered without naming IDs. Given in the reply only when the question is about them.
                idLines: idList(false),
                ...(input.idsAsked && own.some(call => call.outcome === "failure") && { [supportList]: [idList(true, true), idList(true)] }),
                // Asked about an experiment: each Work IQ call's experiment signal in WIRE's words; a call WIRE read before it kept Copilot's details says so.
                ...(experimentAsked && own.length && { experimentLines: sharedSignal ? `- For each Work IQ call in this request: ${signalFor(own[0])}` : [...own].sort((a, b) => String(a.startedAt ?? "").localeCompare(String(b.startedAt ?? "")))
                    .map(call => `- ${call.tool}${call.started ? `, ${call.started}` : ""}: ${signalFor(call)}`).join("\n") }),
                // Asked about effort (or model and effort): what this prompt itself ran at, from its own model requests as Copilot recorded
                // them, then any change later in it. Never the chat's starting setting, call counts or a guess.
                ...(effortAsked && { effortLines: promptEffortLines(reading, snapshot.data.modelNames, local, recordedModel(scenario, snapshot.data.modelNames)) }),
                ...(input.modelDetailsAsked && { effortCounts: reading?.requestEffort?.plain ?? null }),
                ...(input.usageDetailsAsked && { modelUsage: modelUsageOf(scenario.usage, snapshot.data.modelNames) }),
                ...(tokensAsked && { tokenLines: tokenLinesOf(scenario) }),
                evidenceUrl: evidenceUrl(snapshot.origin, scenario),
            };
        },

        async compareCall({ interactionId, toolCallId, days, from, to }) {
            const context = timeContext();
            const period = from || to || days ? periodFilters({ days, from, to }, { now: now(), timeZone: context.timeZone }) : {};
            const snapshot = await read(period, { interactionId, toolCallId });
            const cards = hiddenCards(), hidden = hiddenIds(snapshot.data, cards);
            if (cards.unknown || hidden.has(interactionId)) throw new WireToolError("interaction_hidden", HIDDEN_ONE);
            const all = calls(snapshot);
            const own = all.filter(call => call.interactionId === interactionId);
            if (!own.length) throw new WireToolError("interaction_not_found", "That interaction has no Work IQ tool calls in this period.");
            const target = toolCallId ? own.find(call => call.toolCallId === toolCallId)
                : own.find(call => call.outcome === "failure") ?? own[0];
            if (!target) throw new WireToolError("call_not_found", "That tool call isn't part of the interaction.");
            const others = all.filter(call => call !== target && !hidden.has(call.interactionId));
            const sameOperation = others.filter(call => call.tool === target.tool && call.operation === target.operation).sort(newestFirst);
            const byOutcome = list => list.reduce((counts, call) => ({ ...counts, [call.outcome]: (counts[call.outcome] ?? 0) + 1 }), {});
            // Counts and examples both come from visible calls only, so nothing hidden can be worked out from them.
            return {
                period: Object.keys(period).length ? { ...period, timeZone: context.timeZone } : "all recorded activity",
                call: target,
                sameOperation: {
                    outcomes: byOutcome(sameOperation),
                    recentSucceeded: sameOperation.filter(call => call.outcome === "success").slice(0, 5),
                    recentFailed: sameOperation.filter(call => call.outcome === "failure").slice(0, 5),
                },
                failureComparison: visibleFailureComparison(snapshot.data, all, target, hidden),
                ...withheld(cards.refs.size > 0),
            };
        },

        // Patterns of failed, unanswered, incomplete and empty Work IQ calls for eval-case discovery. Never prompt text.
        // Compact by default; `details` (pattern ids) returns everything WIRE knows about those patterns.
        // The eval result leaves room for its answer guidance (about 6.5 KB) under the agent's read budget: as many of the
        // strongest rows as fit, never fewer than three; the rest are summed up in morePatterns.
        async evalPatterns({ days, from, to, tool, service, kind, details, authors, repeatTimes, retryAsked, retrySummary, incidentAsked, requestRetryAsked, clarifyRetryUnit, followUpAsked, qualityAsked, caseAftermath } = {}) {
            if (clarifyRetryUnit) return { responseType: "clarification", reply: "Ask this question before comparing counts.",
                opening: "Should I count each failed call, or each request with at least one failed call?" };
            const { snapshot, analysis, period } = await evalRead({ days, from, to, repeatTimes,
                compareRepeats: retryAsked && !requestRetryAsked && !details?.length && !repeatTimes && (retrySummary || incidentAsked) });
            const scope = { ...period, ...(tool && { tools: [tool] }), ...(service && { workloads: [service] }) };
            const summary = fitted(rows => evalSummary(analysis, { tool, service, kind, details, authors, repeatTimes: repeatTimes === true, retry: retryAsked, retrySummary, incidentAsked, requestRetryAsked,
                followUpAsked, qualityAsked, caseAftermath, origin: snapshot.origin, rows }));
            // Empty reads are successful calls. A view limited to problem outcomes would exclude the very records being counted.
            const failures = kind === "failed" || summary.afterFailedCalls;
            const wireView = views.analyze(failures ? { ...scope, outcomes: ["failure"] } : scope);
            return {
                period: { ...period, timeZone: snapshot.context.timeZone },
                ...(period.to === civilDay(now(), snapshot.context.timeZone) && { openDay: period.to }),
                ...((tool || service || kind) && { filters: { tool: tool ?? null, service: service ?? null, kind: kind ?? null } }),
                ...summary,
                ...(chatsCounted(snapshot.data) && { chats: chatsCounted(snapshot.data) }),
                ...withheld(anyHidden()),
                wireView, ...(!summary.details && !summary.incident && { wireUrl: `${snapshot.origin}${wireView}` }),
            };
        },

        // Writes suggested eval cases to a Markdown file the user keeps, after the user agreed. WIRE stores nothing.
        // WIRE's facts are copied in from the cases' pattern ids. Anything wrong comes back as a list of fields to fix,
        // never a bare failure. A case that repeats the user's own prompt words is refused; the prompt text is read
        // here only to check that and is never returned.
        async saveEvalCases({ cases, userAgreed, scope = null } = {}) {
            const notSaved = (problems, next) => ({ saved: false, problems, next, caseShape: CASE_SHAPE });
            if (userAgreed !== true) {
                return notSaved([{ case: null, field: "userAgreed", expected: "true, only after the user said yes to saving the file" }],
                    "Ask the user with ask_user whether to save these suggested cases to a file in Documents\\WIRE eval cases. Call this again with userAgreed true only if they say yes.");
            }
            const checked = checkEvalCases(cases);
            if (checked.problems) return notSaved(checked.problems, "Fix every listed field in one go, then call wire_save_eval_cases again with the whole document.");
            const { snapshot, analysis } = await evalRead(checked.document.source.period);
            const hidden = hiddenIds(snapshot.data);
            const filled = fillEvidence(checked.document, analysis, { scenarios: snapshot.data.scenarios, hidden, scope });
            if (filled.problems?.some(item => item.hidden)) throw new WireToolError("interaction_hidden", HIDDEN_ONE);
            if (filled.problems) return notSaved(filled.problems, "Fix every listed field in one go, then call wire_save_eval_cases again with the whole document.");
            const byId = new Map((snapshot.data.scenarios ?? []).map(scenario => [scenario.scenarioId, scenario]));
            const texts = filled.interactions.flatMap(id => [byId.get(id)?.userPrompt, ...(byId.get(id)?.followUpPrompts ?? [])]).map(prompt => prompt?.text).filter(Boolean);
            const copied = verbatimCases(filled.document, promptRuns(texts));
            if (copied.length) {
                return notSaved(copied.map(id => ({ case: id, field: "title, scenario, input or expectations", expected: "general words: this case repeats words from the user's own prompt" })),
                    "Rewrite those cases to describe the kind of request with {placeholders}, not the user's words, then save again.");
            }
            const stamp = now();
            const { timeZone, locale } = snapshot.context;
            const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" })
                .formatToParts(stamp).map(part => [part.type, part.value]));
            const directory = evalDirectory();
            await mkdir(directory, { recursive: true });
            const base = path.join(directory, `wire-eval-cases-${parts.year}-${parts.month}-${parts.day}-${parts.hour}${parts.minute}${parts.second}`);
            const savedAt = new Intl.DateTimeFormat(locale, { timeZone, dateStyle: "medium", timeStyle: "short" }).format(stamp);
            // The file's overview covers the calls the cases were drawn from: the scope of the read they came from (one tool, service or
            // kind), never every tool's calls.
            const within = Object.fromEntries(["tool", "service", "kind"].filter(key => typeof scope?.[key] === "string" && scope[key]).map(key => [key, scope[key]]));
            const document = { ...filled.document, source: { ...filled.document.source, product: "WIRE", timeZone, ...(Object.keys(within).length && { filters: within }), ...(anyHidden() && { basis: "visible activity only" }) } };
            const charts = evalCharts(document, pointed(evalSummary(analysis, within)), { timeZoneName: timeZoneName(timeZone) });
            // Never overwrites: a second save in the same second gets a numbered name, and its charts share that name.
            let file, written;
            for (let attempt = 1; ; attempt++) {
                const stem = `${base}${attempt > 1 ? `-${attempt}` : ""}`;
                written = charts.map(chart => ({ ...chart, file: `${path.basename(stem)}-${chart.name}.svg`, full: `${stem}-${chart.name}.svg` }));
                file = `${stem}.md`;
                const markdown = renderEvalCases(document, { origin: snapshot.origin, savedAt, timeZoneName: timeZoneName(timeZone), charts: written });
                try { await writeFile(file, markdown, { flag: "wx" }); break; }
                catch (error) { if (error.code !== "EEXIST" || attempt >= 50) throw error; }
            }
            for (const chart of written.filter(chart => !chart.line)) await writeFile(chart.full, svgBars(chart));
            // What the file opens with, from the charts actually written: a severity split too even to chart is one line, not a chart.
            const drawn = written.filter(chart => !chart.line).map(chart => ({ kinds: "the problem kinds", severity: "the cases by severity", patterns: "the patterns the cases rest on" })[chart.name]).filter(Boolean);
            const both = items => items.length > 1 ? `${items.slice(0, -1).join(", ")} and ${items.at(-1)}` : items[0];
            const opensWith = drawn.length ? `It opens with ${drawn.length === 1 ? "a chart" : `${drawn.length} charts`}: ${both(drawn)}${written.some(chart => chart.line && chart.name === "severity") ? `, with a severity line ${drawn.length === 2 ? "between them" : "alongside it"}` : ""}.` : null;
            return { saved: true, file, period: document.source.period, charts: written.filter(chart => !chart.line).map(chart => chart.full), cases: document.cases.length, savedInWire: false, ...(opensWith && { opensWith }),
                // Each saved case with its own patterns, so a reply that shows the cases pairs them as saved, not by a shared evidence link.
                casePatterns: document.cases.map(item => ({ id: item.id, title: item.title, patternIds: item.evidence?.patternIds ?? [] })),
                note: `Give the full file path, say what it opens with (${opensWith ? `\`opensWith\`, as written` : "no charts"}), say every case is suggested, and say nothing was saved in WIRE.` };
        },
        async promptText({ interactionId }) {
            const snapshot = await read();
            const scenario = scenarioOf(snapshot, interactionId);
            refuseHidden(snapshot.data, scenario.scenarioId);
            const visible = visibleMessages(snapshot.data, scenario);
            const prompt = (value, reading) => ({ text: value.text, recordedAt: value.sourceTimestamp ?? null,
                sender: reading?.sender ?? null, senderReason: reading?.senderReason ?? null });
            const root = scenario.userPrompt?.text && visible(scenario.userPrompt) ? prompt(scenario.userPrompt, scenario.promptSender) : null;
            const messages = (scenario.followUpPrompts ?? []).filter(item => item?.text && visible(item)).map(item => ({
                ...prompt(item, laterSender(snapshot.data, scenario, item)), requestRelation: item.requestRelation ?? "unknown",
            }));
            return {
                interactionId,
                prompt: root,
                followUps: messages.filter(item => item.requestRelation === "same-request"),
                contextMessages: messages.filter(item => item.requestRelation !== "same-request"),
                association: root && Object.hasOwn(scenario, "chatOrigin") ? scenario.promptAssociation ?? null : null,
            };
        },

        // Analyze: any combination of WIRE's own filters, layer, grouping and time buckets.
        async query(input = {}) {
            if (input.sourceCoverage) return sourceCoverage(input.sourceCoverage);
            const result = await widened(input, await nearEmpty(input, await this.queryPeriod(input), next => this.queryPeriod(next)), next => this.queryPeriod(next));
            // A breakdown of failed calls only: each group's calls of every outcome too, and over time each period's calls, so its
            // failures can be read against them as a rate.
            const outcomes = input.filters?.outcomes;
            const series = Boolean(input.bucket && result?.timeSeries?.points?.length);
            if ((!input.groupBy && !series) || !Array.isArray(outcomes) || !outcomes.length || outcomes.includes("success") || !(result?.groups?.length || series)) return result;
            const { outcomes: _outcomes, ...rest } = input.filters;
            const all = await this.queryPeriod({ ...input, ...(result.period && { from: result.period.from, to: result.period.to, days: undefined }), filters: rest }).catch(() => null);
            const calls = new Map((all?.groups ?? []).map(group => [group.label, group.calls]));
            const perPoint = new Map((all?.timeSeries?.points ?? []).map(point => [point.from, point.calls]));
            // A card hidden since the first read could be in its count of every outcome, so that count is dropped.
            return { ...result, ...(anyHidden() && { [allOutcomes]: undefined }), ...(input.groupBy && { groups: result.groups.map(group => calls.has(group.label) ? { ...group, allCalls: calls.get(group.label) } : group) }),
                ...(series && perPoint.size && { timeSeries: { ...result.timeSeries, points: result.timeSeries.points.map(point => perPoint.has(point.from) ? { ...point, allCalls: perPoint.get(point.from) } : point) } }) };
        },
        async trends(input = {}) {
            if (input.outcomesAsked) throw new WireToolError("outcomes_not_trend", "How calls went over a period is WIRE's Analyze breakdown (each tool's share, success rate and the failures behind them), not a trend over time.");
            return widened(input, await nearEmpty(input, await this.trendsPeriod(input), next => this.trendsPeriod(next)), next => this.trendsPeriod(next));
        },

        async queryPeriod({ days, from, to, filters = {}, layer, groupBy: asked, bucket, limit, about, copilotAsked, asked: declared } = {}) {
            // A call summary needs every tool, including those without failures. Keep a single tool split by service.
            const byTool = !filters.tools?.length && ([].concat(filters.workloads ?? []).length === 1 || ((!layer || layer === "tool") && !bucket));
            const groupBy = asked ?? (byTool ? "tool" : undefined);
            if (groupBy === "model") return byModel({ days, from, to, filters, copilotAsked, asked: declared });
            const { from: _from, to: _to, ...rest } = filters;
            const period = periodFilters({ days, from: from ?? _from, to: to ?? _to }, { now: now(), timeZone: timeContext().timeZone });
            const merged = { ...rest, ...period };
            return withSession(async session => {
                const snapshot = await snapshotOf(session, { filters: merged, ...(layer && { layer }), ...(groupBy && { groupBy }),
                    ...(bucket && { bucket }), ...(limit && { limit }) });
                const analytics = snapshot.analytics ?? {};
                const hidden = hiddenIds(snapshot);
                const today = civilDay(now(), session.context.timeZone);
                const base = {
                    measure: analytics.label ?? null, countUnit: analytics.unit ?? null, layer: analytics.layer ?? layer ?? "tool",
                    groupBy: analytics.groupBy ?? groupBy ?? null,
                    period: { ...period, timeZone: session.context.timeZone },
                    ...(period.to === today && { openDay: today }),
                    filters: merged,
                    wireView: views.analyze(merged, { layer, bucket }),
                    wireUrl: `${session.origin}${views.analyze(merged, { layer, bucket })}`,
                };
                // WIRE's aggregate can include hidden activity; while any card is hidden, only a visible-only summary is shared.
                if (anyHidden()) {
                    const rows = (analytics.calls ?? []).filter(row => !hidden.has(row.scenarioId));
                    return { ...base, visibleOnly: visibleSummary(rows, { service: serviceOf, interaction: row => row.scenarioId, readings: analytics.serviceReadings }), ...(about !== "timing" && whyFailed(snapshot, session, hidden, merged)),
                        ...withUnread(snapshot, session.origin, rows, { ranges: [period], timeZone: session.context.timeZone, hiding: anyHidden() }), ...withheld(true),
                        // WIRE's period reading of Copilot's own facts counts hidden activity too, so it isn't shared while any card is hidden.
                        ...(analytics.copilotFacts && { copilotFactsWithheld: true }), ...(analytics.fetchPatterns && { fetchPatternsWithheld: true }), ...(analytics.runFacts && { runFactsWithheld: true }) };
                }
                const summarize = about === "timing" && (layer ?? "tool") === "tool" && analytics.layer === "tool"
                    && (!groupBy || groupBy === analytics.groupBy) ? timedGroupSummary(analytics) : groupSummary;
                // Copilot's own facts about these calls and their chats over the period (saved to a file, how full the chat was, its failure
                // types, the chats' Copilot version and effort), as WIRE reads them, each model named as WIRE's screens name it.
                const named = id => typeof snapshot.modelNames?.[id] === "string" && snapshot.modelNames[id].trim() ? snapshot.modelNames[id].trim() : id;
                const copilotFacts = analytics.copilotFacts ? { ...analytics.copilotFacts, ...(analytics.copilotFacts.chats && { chats: { ...analytics.copilotFacts.chats,
                    effortByModel: (analytics.copilotFacts.chats.effortByModel ?? []).map(entry => ({ ...entry, model: named(entry.model) })) } }) } : null;
                if (copilotAsked?.includes("file") && copilotFacts?.savedToFile?.count && base.layer === "tool") {
                    const saved = calls({ data: snapshot, context: session.context, origin: session.origin })
                        .filter(call => call.copilotFacts?.savedToFile && call.evidenceUrl).sort(newestFirst);
                    copilotFacts.savedToFile = { ...copilotFacts.savedToFile, examples: saved.slice(0, 5).map(({ tool, started, evidenceUrl }) => ({ tool, started, evidenceUrl })) };
                }
                return {
                    ...base,
                    ...(copilotFacts && { copilotFacts }),
                    // WIRE's period reading of real paging against fetching the same thing again (shares percentage first, then the count).
                    ...(analytics.fetchPatterns && { fetchPatterns: analytics.fetchPatterns, ...(fetchLinesOf(analytics.fetchPatterns) && { fetchLines: fetchLinesOf(analytics.fetchPatterns) }) }),
                    // How the period's requests ended, who ended them, trims, model switches and agents, as WIRE's debug facts read them.
                    ...(analytics.runFacts && { runFacts: analytics.runFacts, ...(runFactLinesOf(analytics.runFacts) && { runFactLines: runFactLinesOf(analytics.runFacts) }) }),
                    totals: totals(analytics.totals),
                    groups: (analytics.visibleGroups ?? analytics.groups ?? []).map(summarize)
                        .map(group => (analytics.groupBy ?? groupBy) === "workload" ? namedService(group, analytics.serviceReadings) : group),
                    otherGroup: analytics.otherGroup ? summarize(analytics.otherGroup) : null,
                    // A day-by-day series only when asked for, or when there's no grouping for a chart: it's the bulkiest part.
                    timeSeries: analytics.timeSeries && (bucket || (analytics.visibleGroups ?? analytics.groups ?? []).length < 2) ? {
                        bucket: analytics.timeSeries.bucket,
                        points: wholeTimeline(analytics.timeSeries.points ?? [], analytics.timeSeries.bucket, period).map(point => {
                            const kind = analytics.timeSeries.bucket;
                            const full = !DAY.test(point.from ?? "") || !DAY.test(point.to ?? "") ? true
                                : kind === "week" ? shiftDay(point.from, 6) === point.to && new Date(`${point.from}T00:00:00Z`).getUTCDay() === 1
                                : kind === "month" ? point.from.endsWith("-01") && shiftDay(point.to, 1).endsWith("-01") : true;
                            const label = DAY.test(point.from ?? "") && DAY.test(point.to ?? "")
                                ? bucketLabel({ from: point.from, to: point.to, full, today, years: yearLong(period.from, period.to) }) : { from: point.from, to: point.to };
                            return { ...label, ...totals(point) };
                        }),
                    } : null,
                    // Only caveats that change how the numbers read; WIRE's counting notes and its legacy-collection note are for WIRE's own screens.
                    ...(caveats(analytics).length && { caveats: caveats(analytics) }),
                    ...(!merged.chatStates && chatsCounted(snapshot) && { chats: chatsCounted(snapshot) }),
                    ...withUnread(snapshot, session.origin, analytics.calls ?? [], { ranges: [period], timeZone: session.context.timeZone, hiding: anyHidden() }),
                    ...(about !== "timing" && whyFailed(snapshot, session, hidden, merged, copilotAsked?.includes("version"), { asked: declared,
                        // Asked which services were behind the failures, each failure listed names its own.
                        byService: asked === "workload" && (layer ?? "tool") === "tool" && !bucket && [merged.workloads ?? []].flat().length !== 1 && Array.isArray(declared) && declared.includes("failures") && !declared.includes("version") })),
                };
            });
        },

        // Trends: WIRE's measures over a period, as totals and a daily series.
        async trendsPeriod({ days = 30, from, to, measures, filters: given = {}, splitBy, bucket, usageBy, countsAsked } = {}) {
            // Dates in filters are the period (Trends itself takes only its supported filters).
            const { from: _from, to: _to, ...filters } = given;
            const period = periodFilters({ days, from: from ?? _from, to: to ?? _to }, { now: now(), timeZone: timeContext().timeZone });
            if (!period.from || !period.to) throw new WireToolError("invalid_period", "Trends needs both a start and an end date.");
            if (splitBy) {
                const used = splitBucket(period, bucket, { splitBy, countsAsked });
                return { ...await splitTrends({ period, filters, splitBy, bucket: used }), ...(bucket && bucket !== used && { bucketAsked: bucket }) };
            }
            // Without named measures, the two that answer most questions; each other measure is one request away.
            const chosen = measures?.length ? measures : ["rhythm", "problems"];
            if (chosen.some(measure => !TREND_MEASURES.includes(measure))) {
                throw new WireToolError("invalid_measure", `Use these trend measures: ${TREND_MEASURES.join(", ")}.`);
            }
            if (usageBy && !["model", "author", "tool"].includes(usageBy)) throw new WireToolError("invalid_measure", "Group token usage by model, author or tool.");
            return withSession(async session => {
                // One read of the whole period gives the revision Trends must match and the hidden interactions it counted.
                const scope = { from: period.from, to: period.to, ...(filters.tool && { tools: [filters.tool] }), ...(filters.service && { workloads: [filters.service] }),
                    ...(filters.origins && { origins: filters.origins }), ...(filters.chatStates && { chatStates: filters.chatStates }) };
                const snapshot = await snapshotOf(session, { filters: scope });
                const hidden = hiddenIds(snapshot);
                if (anyHidden()) {
                    // WIRE's Trends measures include hidden activity; share only a visible-only day-by-day count instead.
                    const day = new Intl.DateTimeFormat("en-CA", { timeZone: session.context.timeZone, year: "numeric", month: "2-digit", day: "2-digit" });
                    const days = new Map();
                    for (const row of (snapshot.analytics?.calls ?? []).filter(row => !hidden.has(row.scenarioId) && row.startedAt)) {
                        const date = day.format(new Date(row.startedAt));
                        const entry = days.get(date) ?? { date, calls: 0, failedCalls: 0, interactions: new Set(), withProblems: new Set() };
                        entry.calls++; entry.interactions.add(row.scenarioId);
                        if (row.outcome === "failure") entry.failedCalls++;
                        if (["failure", "partial", "transport"].includes(row.outcome)) entry.withProblems.add(row.scenarioId);
                        days.set(date, entry);
                    }
                    return {
                        period: { ...period, timeZone: session.context.timeZone }, filters,
                        visibleOnly: { basis: "visible activity only", measuresWithheld: chosen, ...(filters.author && { authorFilterApplied: false }),
                            daily: [...days.values()].sort((a, b) => a.date.localeCompare(b.date)).map(entry => ({ date: entry.date, calls: entry.calls,
                                failedCalls: entry.failedCalls, interactions: entry.interactions.size, interactionsWithProblems: entry.withProblems.size })) },
                        ...withUnread(snapshot, session.origin, (snapshot.analytics?.calls ?? []).filter(row => !hidden.has(row.scenarioId)), { ranges: [period], timeZone: session.context.timeZone, hiding: anyHidden() }),
                        ...withheld(true),
                        wireUrl: `${session.origin}${views.trends(chosen.length === 1 ? chosen[0] : undefined, period)}`,
                    };
                }
                const value = await session.call("/api/trends", { expectedRevision: snapshot.revision, from: period.from, to: period.to,
                    timeContext: session.context, filters, ...(usageBy && chosen.includes("usage") && { usageQuestion: usageBy }) }, "WIRE couldn't read Trends.");
                const { calls: periodCalls, members } = membersOf(snapshot, hidden, value.members);
                // A model is named as WIRE's screens name it (its `modelNames`); its ID stays in `model`.
                const byModel = measure => measure === "models" || (measure === "usage" && usageBy === "model");
                const named = (measure, entry) => {
                    const name = byModel(measure) && typeof entry.label === "string" ? snapshot.modelNames?.[entry.label] ?? snapshot.modelNames?.[entry.id] : null;
                    return typeof name === "string" && name.trim() && name.trim() !== entry.label ? { ...entry, label: name.trim(), model: entry.id ?? entry.label } : entry;
                };
                return {
                    period: { ...period, timeZone: session.context.timeZone },
                    ...(period.to === civilDay(now(), session.context.timeZone) && { openDay: period.to }),
                    filters,
                    totals: { calls: value.totals?.calls ?? null, interactions: value.totals?.interactions ?? null },
                    measures: Object.fromEntries(chosen.map(measure => {
                        const overall = (value.totals?.values?.[measure] ?? []).map(compactValue).map(entry => named(measure, entry));
                        // Days list only the entries that occurred, so a long period stays readable in one result.
                        // Only days with something to count (and an incomplete day, so its state is known); a missing day was 0.
                        const several = overall.length > 1;
                        // Call activity is counted in calls and interactions; WIRE's own count/eligible/percent for it is each day's share of
                        // its Trends week, which reads as a share of something else once a period cuts a week, so it isn't passed on.
                        const plain = measure === "rhythm" ? ({ count: _count, eligible: _eligible, percent: _percent, ...entry }) => entry : entry => entry;
                        const daily = (value.days ?? []).map(day => ({ date: day.date, ...(day.complete === false && { complete: false }),
                            values: (day.values?.[measure] ?? []).map(compactValue).map(entry => named(measure, entry)).filter(entry => entry.count !== 0 || entry.calls || (!several && entry.eligible))
                                .map(({ id, label, context, ...entry }) => several ? { label, ...entry } : entry).map(plain) }))
                            .filter(day => day.values.length || day.complete === false);
                        // Tokens grouped by model, author or tool answer with the period's totals; their day-by-day split is left out.
                        if (usageBy && measure === "usage") return [measure, { overall, daily: null, dailyOmitted: "Grouped token usage gives period totals; ask without the grouping for a day-by-day series." }];
                        if (measure === "rhythm") return [measure, JSON.stringify(daily).length > 12000 ? { overall: overall.map(plain), daily: null, dailyOmitted: "Too many daily entries to list for this period. Give the overall values, or ask for a shorter period." }
                            : { overall: overall.map(plain), daily }];
                        return [measure, JSON.stringify(daily).length > 12000
                            ? { overall, daily: null, dailyOmitted: "Too many daily entries to list for this period. Give the overall values, or ask for a shorter period." }
                            : { overall, daily }];
                    })),
                    note: "Each day lists only entries that occurred; a day missing from daily had none: 0 for counts and totals, no value for medians and rates.",
                    ...(usageBy && chosen.includes("usage") && { usageBy }),
                    ...(chosen.includes("usage") && tokensOf(value.totals?.usagePopulation, members, session.origin, session.context) && { tokens: tokensOf(value.totals?.usagePopulation, members, session.origin, session.context) }),
                    ...(chosen.includes("prompt-size") && promptSizesOf(members, periodCalls, session.origin, session.context, period) && { promptSizes: promptSizesOf(members, periodCalls, session.origin, session.context, period) }),
                    // WIRE's own note on chats behind these numbers, when it serves one (null: nothing that changes them); else the plugin's count.
                    ...(value.coverage && "historyNote" in value.coverage ? noteLine(value.coverage.historyNote, session.origin)
                        : withUnread(snapshot, session.origin, snapshot.analytics?.calls ?? [], { ranges: [period], timeZone: session.context.timeZone })),
                    wireViews: Object.fromEntries(chosen.map(measure => [measure, views.trends(measure, period)])),
                    wireUrl: `${session.origin}${views.trends(chosen.length === 1 ? chosen[0] : undefined, period)}`,
                };
            });
        },

        // Compare: two periods over the same scope, computed by WIRE's period comparison.
        async comparePeriods({ baseline, later, filters = {}, layer, details = false, relative = false } = {}) {
            for (const range of [baseline, later]) {
                if (!range?.from || !range?.to || !DAY.test(range.from) || !DAY.test(range.to) || range.from > range.to) {
                    throw new WireToolError("invalid_period", "Give each period a start and end date as YYYY-MM-DD.");
                }
            }
            const days = range => Math.round((Date.parse(range.to) - Date.parse(range.from)) / 86400000) + 1;
            // An earlier period that shares days with the later one would count those days on both sides: it becomes the same
            // number of days just before the later period, and `overlap` keeps what was asked for the line that says so.
            const overlap = baseline.from <= later.from && baseline.to >= later.from ? { asked: { from: baseline.from, to: baseline.to } } : null;
            if (overlap) baseline = { from: shiftDay(later.from, -days(baseline)), to: shiftDay(later.from, -1) };
            const result = { ...(await this.comparePeriodsOnce({ baseline, later, filters, layer, details })), ...(overlap && { overlap }) };
            // "This week against last week" when this week so far has almost no calls: WIRE compares the last 7 days with the 7 days
            // before instead, the other reading of the words, and `asked` keeps what this week had for the line that says so.
            const week = periodFilters({ days: 7 }, { now: now(), timeZone: timeContext().timeZone });
            const asked = result.later?.totals?.calls ?? 0;
            if (overlap || relative !== true || days(baseline) !== 7 || days(later) >= 7 || later.to !== week.to || asked > 2) return result;
            const wide = await this.comparePeriodsOnce({ baseline: { from: shiftDay(week.from, -7), to: shiftDay(week.from, -1) }, later: week, filters, layer, details });
            if ((wide.later?.totals?.calls ?? 0) <= asked) return result;
            return { ...wide, asked: { period: { from: later.from, to: later.to }, calls: asked, baseline: { from: baseline.from, to: baseline.to } } };
        },
        async comparePeriodsOnce({ baseline, later, filters = {}, layer, details = false }) {
            const { from: _from, to: _to, ...scope } = filters;
            return withSession(async session => {
                const snapshot = await snapshotOf(session, { filters: scope });
                // WIRE compares exactly the interactions it's given; leaving hidden ones out makes every number visible-only.
                const hidden = hiddenIds(snapshot);
                const value = await session.call("/api/period-comparison", {
                    schemaVersion: 1, expectedRevision: snapshot.revision,
                    options: { timeContext: session.context, ...(layer && { layer }), filters: { scope: "all", ...scope } },
                    periods: { baseline, later },
                    scenarioIds: (snapshot.scenarios ?? []).map(record => record.scenarioId).filter(id => !hidden.has(id)).sort(),
                    withinServices: [],
                }, "WIRE couldn't compare these periods.");
                const today = civilDay(now(), session.context.timeZone);
                const side = (range, period) => ({
                    ...range,
                    ...(range.to === today && { openDay: today }),
                    wireUrl: `${session.origin}${views.analyze({ ...scope, ...range }, { layer })}`,
                    totals: totals(period?.analytics?.totals),
                    topGroups: (period?.analytics?.visibleGroups ?? period?.analytics?.groups ?? []).slice(0, 10).map(groupSummary),
                    changeSummary: strip(period?.changeSummary ?? null),
                });
                const inPeriods = (snapshot.analytics?.calls ?? []).filter(row => !hidden.has(row.scenarioId) && row.startedAt
                    && [baseline, later].some(range => { const day = civilDay(new Date(row.startedAt), session.context.timeZone); return day >= range.from && day <= range.to; }));
                return {
                    baseline: side(baseline, value.periods?.baseline),
                    later: side(later, value.periods?.later),
                    // WIRE's note for each period's own rows, when served; otherwise the plugin's count over both periods.
                    ...(value.periods?.baseline && "historyNote" in value.periods.baseline
                        ? (() => { const notes = [[baseline, value.periods.baseline.historyNote], [later, value.periods.later?.historyNote]].filter(([, note]) => note?.text);
                            const link = notes.find(([, note]) => note.action?.href)?.[1].action;
                            const years = new Set([baseline.from, baseline.to, later.from, later.to].map(day => String(day).slice(0, 4))).size > 1;
                            // Both periods' notes in WIRE's usual words: said once, with each period's count, never the same caveat twice.
                            const UNREAD = /^(\d+) of the (\d+) chats behind these numbers (?:wasn['’]t|weren['’]t) fully read, so these counts may be low\.$/;
                            const counts = notes.map(([range, note]) => [range, UNREAD.exec(note.text.trim())]);
                            const text = notes.length > 1 && counts.every(([, match]) => match)
                                ? `Not every chat behind these numbers was fully read (${counts.map(([range, match]) => `${match[1]} of the ${match[2]} for ${periodLabel(range.from, range.to, years)}`).join(", ")}), so these counts may be low.`
                                : notes.map(([range, note]) => `${periodLabel(range.from, range.to, years)}: ${note.text}`).join(" ");
                            return notes.length ? { unreadChats: text
                                + (link ? ` [${link.label ?? "Collection status"}](${session.origin}${link.href})` : "") } : {}; })()
                        : withUnread(snapshot, session.origin, inPeriods, { ranges: [baseline, later], timeZone: session.context.timeZone, note: false })),
                    ...withheld(anyHidden()),
                    timeZone: session.context.timeZone,
                    countUnit: value.comparison?.outcomes?.unit ?? null,
                    filters: scope,
                    ...(details && { comparison: strip(value.comparison ?? null), resultComparison: strip(value.resultComparison ?? null) }),
                    wireView: views.compare(baseline, later, scope, { layer }),
                    wireUrl: `${session.origin}${views.compare(baseline, later, scope, { layer })}`,
                };
            });
        },

        // Compare: any two scopes side by side. Each side has its own period and WIRE filters; WIRE counts each
        // side, and the plugin lines them up. Period-only comparisons stay with WIRE's own Compare (comparePeriods).
        async compareScopes({ a, b, groupBy = "tool", sourceCoverage: coverage } = {}) {
            if (!a || !b) throw new WireToolError("invalid_selection", "Give both sides, a and b.");
            const modelFilter = [a, b].some(side => side.filters?.models);
            if (!["tool", "workload", "endpoint"].includes(groupBy)) throw new WireToolError("invalid_selection", "Group by tool, workload or endpoint.");
            if (coverage) return sourceCoverage(coverage);
            const context = timeContext();
            const today = civilDay(now(), context.timeZone);
            const hiding = anyHidden();
            const field = { tool: row => row.tool, workload: serviceOf, endpoint: row => row.endpoint?.path ?? null }[groupBy];
            // Nearest rank over the available samples, as WIRE computes durations.
            const percentile = (values, share) => values.length ? values[Math.max(0, Math.ceil(share * values.length) - 1)] : null;
            return withSession(async session => {
                const side = async input => {
                    const period = periodFilters(input, { now: now(), timeZone: context.timeZone });
                    const filters = { ...(input.filters ?? {}), ...period };
                    const snapshot = await snapshotOf(session, { filters, groupBy });
                    const hidden = hiddenIds(snapshot);
                    const rows = (snapshot.analytics?.calls ?? []).filter(row => !hidden.has(row.scenarioId));
                    const durations = rows.map(row => row.durationMs).filter(Number.isFinite).sort((x, y) => x - y);
                    const groups = hiding
                        ? [...rows.reduce((all, row) => all.set(field(row) ?? "Unknown", [...(all.get(field(row) ?? "Unknown") ?? []), row]), new Map())]
                            .map(([label, list]) => ({ label, ...visibleTotals(list) })).sort((x, y) => y.calls - x.calls)
                        : (snapshot.analytics?.visibleGroups ?? snapshot.analytics?.groups ?? []).map(groupSummary);
                    const durationMs = hiding || !snapshot.analytics?.totals?.duration ? { median: percentile(durations, 0.5), p95: percentile(durations, 0.95) }
                        : { median: snapshot.analytics.totals.duration.p50Ms ?? null, p95: snapshot.analytics.totals.duration.p95Ms ?? null };
                    const named = groupBy === "workload" ? groups.map(group => namedService(group, snapshot.analytics?.serviceReadings)) : groups;
                    // Every group WIRE counted on this side (not only the 10 listed), for the change between sides; never sent whole.
                    const every = hiding ? named : Array.isArray(snapshot.analytics?.groups) ? (groupBy === "workload"
                        ? snapshot.analytics.groups.map(groupSummary).map(group => namedService(group, snapshot.analytics?.serviceReadings)) : snapshot.analytics.groups.map(groupSummary)) : null;
                    return Object.defineProperty({
                        label: input.label ?? null, period: { ...period, timeZone: context.timeZone }, filters: input.filters ?? {},
                        ...(period.to === today && { openDay: today }),
                        totals: hiding ? visibleTotals(rows) : totals(snapshot.analytics?.totals),
                        interactions: new Set(rows.map(row => row.scenarioId)).size,
                        durationMs,
                        topGroups: named.slice(0, 10),
                        ...(Number.isFinite(durationMs.median) && { durations: { typical: readableDuration(durationMs.median), slowest5Percent: readableDuration(durationMs.p95) } }),
                        ...withUnread(snapshot, session.origin, rows, { ranges: [period], timeZone: context.timeZone, hiding: anyHidden() }),
                        wireView: views.analyze(filters), wireUrl: `${session.origin}${views.analyze(filters)}`,
                    }, "everyGroup", { value: every, enumerable: false });
                };
                // A WIRE without the model filter answers 400; that's the model rejection, with what WIRE can do instead.
                const read = input => side(input).catch(error => { throw modelFilter && error?.status === 400
                    ? new WireToolError("compare_unsupported_dimension", "This WIRE can't count two models side by side yet.") : error; });
                const sideA = await read(a), sideB = await read(b);
                const delta = (x, y) => x == null || y == null ? null : Math.round((y - x) * 10) / 10;
                return {
                    countUnit: "Work IQ tool calls", groupBy, a: sideA, b: sideB,
                    difference: { calls: delta(sideA.totals?.calls, sideB.totals?.calls), failed: delta(sideA.totals?.failed, sideB.totals?.failed),
                        successPoints: rateComparison(sideA, sideB)?.points ?? null,
                        medianMs: delta(sideA.durationMs.median, sideB.durationMs.median) },
                    groupChange: groupChange(sideA, sideB),
                    ...withheld(hiding),
                };
            });
        },

        // WIRE's literal, on-device Search: the same matches the Search box shows, with excerpts.
        async search({ query, types, limit = 25 } = {}) {
            if (typeof query !== "string" || !query.trim() || query.length > 500) throw new WireToolError("invalid_query", "Search for 1 to 500 characters of literal text.");
            const shown = Math.min(Math.max(limit, 1), 100);
            return withSession(async session => {
                // WIRE answers only over its current activity. New activity collected (or another change saved) while it
                // searches retires the search with a fence and no answer, as "stale" does; like WIRE's Search box, the
                // search is asked again, at the next heartbeat so one change costs one new search, and after a change
                // being saved ("changing") has finished. Bounded; a search that doesn't finish is said, never shown as no match.
                let results = null, final = null, requestId = 0, again = false;
                const started = Date.now();
                const ask = () => {
                    if (requestId >= SEARCH_ASKS || requestId && Date.now() - started > SEARCH_RETRY_MS) throw new WireToolError("search_busy",
                        "WIRE Search couldn't finish because new activity kept arriving while it searched. Ask again in a minute.");
                    results = null; again = false;
                    return session.call("/api/search/query", { schemaVersion: 3, purpose: "navigation", query, requestId: ++requestId, ...(types?.length && { types }) },
                        "WIRE couldn't start this search.");
                };
                const stopped = () => new WireToolError("search_unavailable", "WIRE Search stopped before it finished, so it has no result. Ask again; if it keeps stopping, reopen WIRE.");
                await session.stream("/api/search/events", { schemaVersion: 3 }, async event => {
                    if (event.event === "connected" && !requestId) await ask();
                    else if (event.event === "heartbeat" && again) await ask();
                    else if (event.event === "fence" && requestId) {
                        if (["collected", "changed"].includes(event.reason)) again = true;
                        else if (!["indexing", "changing"].includes(event.reason)) throw stopped();
                    } else if (event.event === "results" && event.requestId === requestId) results = event.matches;
                    else if (event.event === "status" && event.requestId === undefined && event.state === "unavailable") throw stopped();
                    else if (event.event === "status" && event.requestId === requestId && !["queued", "searching", "building", "changing"].includes(event.state)) {
                        if (["stale", "superseded"].includes(event.state)) { again = true; return false; }
                        final = event;
                        return true;
                    }
                    return false;
                });
                if (!final) throw stopped();
                const hits = results?.hits ?? [];
                const issues = final?.status?.corpus?.issues ?? [];
                const unreadable = issues.reduce((counts, issue) => {
                    for (const type of issue.types ?? []) counts[`${issue.code}:${type}`] = (counts[`${issue.code}:${type}`] ?? 0) + 1;
                    return counts;
                }, {});
                const target = hit => {
                    const href = String(hit.target?.href ?? "");
                    return { href, interactionId: /^#request\?/.test(href) ? new URLSearchParams(href.split("?")[1]).get("request") : null };
                };
                // WIRE's Search rule for hidden cards: their matches stay out, and while any card is hidden,
                // saved reports and comparisons stay out too, because they could quote one. The note is the same
                // whether or not a hidden card matched, so Search can't be used to ask what hidden cards contain.
                const hiding = anyHidden();
                let visibleHits = hits;
                if (hiding) {
                    const hidden = hiddenIds(await snapshotOf(session, { filters: {} }));
                    visibleHits = hits.filter(hit => !["report", "comparison"].includes(hit.type) && !hidden.has(target(hit).interactionId));
                }
                // Each interaction's card time and evidence link, from one read; repeated matches of the same text in
                // one interaction become one line with a count, so the user can tell the matches apart and open them.
                const ids = new Set(visibleHits.map(hit => target(hit).interactionId).filter(Boolean));
                const cards = new Map();
                if (ids.size) {
                    const data = await snapshotOf(session, { filters: {} });
                    for (const scenario of data.scenarios ?? []) if (ids.has(scenario.scenarioId)) {
                        cards.set(scenario.scenarioId, { ...cardTime({ context: session.context }, scenario, []), evidenceUrl: evidenceUrl(session.origin, scenario) });
                    }
                }
                const merged = [];
                for (const hit of visibleHits) {
                    const { href, interactionId } = target(hit);
                    const provenance = searchProvenance(hit);
                    const key = JSON.stringify([interactionId ?? (href || hit.id), hit.type, provenance, hit.textMatch?.field, hit.title, hit.excerpt,
                        hit.titleExtent, hit.excerptTruncated, hit.textMatch?.excerptStart]);
                    const same = merged.find(item => item.key === key);
                    if (same) { same.count++; continue; }
                    const view = hit.target?.kind === "route" ? safeView(href.replace(/^#/, "/")) : null;
                    const card = interactionId ? cards.get(interactionId) : null;
                    // A retained title can cut through an unusually long word. Keep the match intact.
                    const inTitle = hit.textMatch?.field === "title", start = hit.textMatch?.excerptStart ?? 0;
                    const cut = provenance && typeof hit.title === "string"
                        ? wholeWordTitle(hit.title, inTitle ? hit.textMatch.end ?? 0 : 0, hit.titleExtent) : null;
                    const words = cut?.shortened && inTitle && start + String(hit.excerpt ?? "").length >= cut.end ? String(hit.excerpt).slice(0, Math.max(0, cut.end - start)) : null;
                    const excerpt = words === null ? hit.excerpt : words.replace(/…?$/u, "…");
                    // Search maps displayed and normalized words back to the original field. Don't match the query again.
                    const text = String(excerpt ?? ""), from = hit.textMatch?.start - start, to = hit.textMatch?.end - start;
                    const located = from >= 0 && to > from && to <= text.length;
                    const left = located && from ? text.lastIndexOf("\n", from - 1) + 1 : 0;
                    const right = located ? text.indexOf("\n", to) : -1;
                    let quote = text.slice(left, right < 0 ? text.length : right).trim().replace(/\r?\n/g, " ");
                    if (quote && (left || start) && !quote.startsWith("…")) quote = `…${quote}`;
                    const clipped = right >= 0 || (hit.excerptTruncated ?? (Number.isInteger(hit.textMatch?.end)
                        && start + String(hit.excerpt ?? "").length - hit.textMatch.end >= EXCERPT_CONTEXT));
                    if (quote && clipped && !quote.endsWith("…")) quote = `${quote}…`;
                    merged.push({ key, count: 1, match: { type: hit.type, category: hit.category, title: cut ? cut.text.replace(/\s+/gu, " ") : hit.title, excerpt, ...(quote && { quote }), field: hit.textMatch?.field ?? null,
                        ...(provenance && { provenance }), ...(interactionId && { interactionId }), ...(card?.recorded && { recorded: card.recorded }),
                        ...(card?.evidenceUrl ? { evidenceUrl: card.evidenceUrl } : view && { wireView: view, wireUrl: `${session.origin}${view}` }) } });
                }
                const lines = merged.map(({ count, match }) => ({ ...match, ...(count > 1 && { count }) }));
                return {
                    query, state: final?.state ?? "unknown", total: hiding ? visibleHits.length : results?.total ?? 0,
                    ...(final?.state === "partial" && searchGap(unreadable) && { unsearched: searchGap(unreadable) }),
                    matches: lines.slice(0, shown),
                    omitted: Math.max(0, lines.length - shown),
                    ...(hiding && { hidden: { some: true, note: "Some activity is hidden in WIRE, and it and saved reports and comparisons aren't searched while any card is hidden. Say that some activity is hidden and wasn't searched; nothing about it, and don't suggest restoring it." } }),
                    ...(!visibleHits.length && { note: `WIRE's Search found no ${hiding ? "visible " : ""}match for this exact text. Say so plainly; don't look for it outside WIRE. For a card the user can see, use wire_current_view; otherwise offer to find a request by its time (wire_get_interaction with \`at\`) or failures by date or tool (wire_find_failures).` }),
                };
            });
        },

        // Named report drafts: saved selections of interactions. Adding copies no text;
        // preparing and saving happen in WIRE's Reports page, where the user confirms Save.
        async reportDrafts() {
            return withSession(async session => {
                const catalog = await session.call("/api/report-drafts/list", {}, "WIRE couldn't read your report drafts.");
                // A draft keeps a hidden interaction in its selection, as in WIRE; the agent sees only its visible members.
                const hidden = anyHidden() ? hiddenIds(await snapshotOf(session, { filters: {} })) : new Set();
                return {
                    drafts: catalog.drafts.map(draft => {
                        const kept = draft.scenarioIds.filter(id => !hidden.has(id));
                        return { id: draft.id, name: draft.name, createdAt: draft.createdAt ?? null,
                            interactions: kept.length, unavailable: draft.unavailable, interactionIds: kept.slice(0, 200),
                            ...withheld(anyHidden()) };
                    }),
                    wireView: views.reports(), wireUrl: `${session.origin}${views.reports()}`,
                };
            });
        },

        async editReportDraft({ draftId, name, interactionIds, remove = false } = {}) {
            if (!Array.isArray(interactionIds) || !interactionIds.length || interactionIds.length > 200
                || interactionIds.some(id => typeof id !== "string" || !id || id.length > 300)) {
                throw new WireToolError("invalid_selection", "Choose 1 to 200 interactions by interactionId.");
            }
            if (!draftId === !name) throw new WireToolError("invalid_draft", "Give either an existing draft's id or a new draft's name.");
            if (name !== undefined && (typeof name !== "string" || !name.trim() || name.trim().length > 100)) {
                throw new WireToolError("invalid_draft", "A draft name has 1 to 100 characters.");
            }
            if (remove && !draftId) throw new WireToolError("invalid_draft", "Removing needs an existing draft's id.");
            return withSession(async session => {
                let catalog = await session.call("/api/report-drafts/list", {}, "WIRE couldn't read your report drafts.");
                let id = draftId;
                if (id && !catalog.drafts.some(draft => draft.id === id)) throw new WireToolError("draft_not_found", "That report draft no longer exists.");
                if (!id) {
                    const existing = catalog.drafts.find(draft => draft.name.toLowerCase() === name.trim().toLowerCase());
                    if (existing) throw new WireToolError("draft_exists", `A draft named "${existing.name}" already exists (id ${existing.id}). Add to it by id, or choose another name.`);
                }
                const changed = [], skipped = [];
                // The user can't pick a hidden card for a report in WIRE, so the agent can't add one either.
                const hidden = anyHidden() ? hiddenIds(await snapshotOf(session, { filters: {} })) : new Set();
                for (const interactionId of interactionIds) {
                    if (!remove && hidden.has(interactionId)) { skipped.push({ interactionId, reason: "hidden", note: HIDDEN_ONE }); continue; }
                    // Each edit sets membership, so repeating one after a refused (409) write can't add twice.
                    const edit = () => session.call("/api/report-drafts/edit", {
                        ...(id ? { id } : { name: name.trim() }), scenarioId: interactionId, expected: catalog.version, included: !remove,
                    }, "WIRE didn't change the draft.");
                    let result;
                    for (let attempt = 0; attempt < 2; attempt++) {
                        try {
                            result = await edit();
                        } catch (error) {
                            if (error.status === 409 && !attempt) {
                                catalog = await session.call("/api/report-drafts/list", {}, "WIRE couldn't read your report drafts.");
                                continue;
                            }
                            if (!error.status) throw unconfirmedDraft(error);
                            skipped.push({ interactionId, reason: error.message });
                            break;
                        }
                        if (!result?.catalog) throw unconfirmedDraft();
                        break;
                    }
                    if (!result) continue;
                    catalog = result.catalog;
                    id = result.draftId ?? id;
                    changed.push(interactionId);
                }
                const draft = catalog.drafts.find(item => item.id === id);
                return {
                    draft: draft ? { id: draft.id, name: draft.name, interactions: draft.scenarioIds.filter(member => !hidden.has(member)).length, unavailable: draft.unavailable,
                        ...withheld(anyHidden()) } : null,
                    [remove ? "removed" : "added"]: changed, skipped,
                    next: "Open WIRE's Reports page, choose this draft, pick the format and review the preview. Only the user can Save.",
                    wireView: views.reports(), wireUrl: `${session.origin}${views.reports()}`,
                };
            });
        },

        async collectionStatus({ versionOnly, sourceCounts, compareChatTotals } = {}) {
            return withSession(async session => {
                const status = await session.call("/api/collection/status", {}, "WIRE couldn't read collection status.");
                const keep = ["state", "connected", "lastCheckedAt", "lastNewDataAt", "checkedWindow", "lastCheck", "lastCheckWarning", "lastFailure", "error", "sources", "historyGap"];
                // The times a person reads, on WIRE's clock and named as WIRE's screens name its time zone.
                const { timeZone, locale } = session.context;
                const zone = timeZoneName(timeZone);
                const at = iso => iso && !Number.isNaN(Date.parse(iso))
                    ? `${new Intl.DateTimeFormat(locale, { timeZone, month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(iso))} ${zone}` : null;
                const times = Object.fromEntries([["lastChecked", status.lastCheckedAt], ["lastNewActivity", status.lastNewDataAt], ["lastSavedCheck", status.lastCheck?.completedAt],
                    ["windowStart", status.checkedWindow?.since], ["windowEnd", status.checkedWindow?.until],
                    ["lastFailure", status.lastFailure?.failedAt]].map(([key, iso]) => [key, at(iso)]).filter(([, value]) => value));
                // Each checked source's Work IQ plugin, version and address, as WIRE's checks recorded them, as ready lines; the readings
                // themselves stay out of the result.
                // Local discovery and approved sources both carry machine paths. Only the status facts leave WIRE.
                const sources = status.sources && Object.fromEntries(Object.entries(status.sources).map(([origin, entry]) => {
                    const { approved, paused, state, chats, interactions, detected } = entry ?? {};
                    return [origin, { approved, paused, state, chats, interactions,
                        detected: detected == null ? detected : { available: detected.available, reason: detected.reason } }];
                }));
                const sourceLines = Object.entries(status.sources ?? {}).map(([origin, entry]) => workIqStatusLine(SURFACES[origin] ?? origin, entry?.workIq, at, versionOnly)).filter(Boolean);
                // Work IQ's SDK version is the same for every source: not reported. Said once, after the sources.
                const workIqLines = sourceLines.length ? [...sourceLines, `- Work IQ SDK: ${NO_SDK}`].join("\n") : "";
                const savedChats = status.historyCoverage?.eligible;
                return { status: strip(Object.fromEntries(keep.filter(key => status[key] !== undefined).map(key => [key, key === "sources" ? sources : status[key]]))), times,
                    ...((sourceCounts || compareChatTotals) && Number.isSafeInteger(savedChats) && savedChats >= 0 && { savedChats }),
                    ...(workIqLines && { workIqLines }), wireUrl: `${session.origin}${views.collection()}` };
            });
        },
    };
    // The four whose answers have request lines.
    for (const name of ["findFailures", "getInteraction", "evalPatterns", "query"]) tools[name] = laidOutFrom(tools[name]);
    return tools;
}
