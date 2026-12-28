// Gathers a findings deck's facts from the same WIRE evidence reads the WIRE agent's tools make (wire_query,
// wire_trends, wire_find_failures and wire_eval_patterns), so every figure on a slide is one those tools return.
// The deck carries no prompt text, chat names, models or request IDs: only tools, operations, services, dates,
// counts, durations and recorded errors.
import { ADVICE, entriesOf, kindStep, leftOutOf, MORE, saidOf, WORDS } from "../../../com.github.copilot/extensions/wire/wire-guidance.mjs";
import { inQuotes, plain, pointerIn } from "../../../com.github.copilot/extensions/wire/wire-entry-errors.mjs";

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const shiftDay = (day, by) => new Date(Date.parse(`${day}T12:00:00Z`) + by * 86400000).toISOString().slice(0, 10);
const daysBetween = (from, to) => Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86400000) + 1;
const tenth = value => Math.round(value * 10) / 10;
// WIRE's own phrase shape: percentage first, then the count of the true denominator.
export const phrase = (part, whole, unit) => `${tenth(part / whole * 100).toLocaleString("en-US")}% (${part} of ${whole} ${unit})`;

function totalsOf(result) {
    const totals = result?.totals ?? result?.visibleOnly?.totals ?? null;
    if (!totals?.calls) return null;
    const successPercent = totals.successPercent ?? tenth(totals.succeeded / totals.calls * 100);
    return { calls: totals.calls, succeeded: totals.succeeded, failed: totals.failed, successPercent,
        phrase: phrase(totals.succeeded, totals.calls, "Work IQ tool calls") };
}

// What a group's details, result or returned entries say beside the calls' own message, with whose words they are; null when it's all in the message.
function elsewhereOf(group) {
    const own = group.message ?? (group.messageRecorded ? group.recorded : null), said = saidOf({ message: own, codes: group.codes, httpStatus: group.httpStatus, [WORDS]: group[WORDS], [MORE]: group[MORE] });
    const { quote, gaps } = entriesOf(group), entries = [quote, ...gaps].filter(Boolean);
    const words = [...(said ? [said] : leftOutOf(group)), ...entries];
    return !words.length || !entries.length && said === inQuotes(own) ? null : words.join("; ");
}
// The recorded error a group carries, as WIRE wrote it; a code WIRE kept without its text says so.
function recordedOf(group) {
    if (group.message) return group.message;
    if (elsewhereOf(group)) return elsewhereOf(group);
    if (group.recorded) return plain(group.recorded);
    if (group.codes?.length) return `Code ${group.codes.join(", ")}; ${plain(group.noMessage ?? "no message recorded")}.`;
    return group.summary ? plain(group.summary) : null;
}

// What a group's calls kept beyond its recorded line: the error text itself when WIRE says which it is (`message`, null for none;
// WIRE groups calls by their text, so one group is one text), and statuses only a returned entry recorded, never the call's own.
function retained(group) {
    return { ...(elsewhereOf(group) && { elsewhere: elsewhereOf(group) }), ...(group.messageRecorded ? { message: group.recorded } : "message" in group && { message: group.message ?? null }), returnedStatuses: group.returnedStatuses ?? [], ...inEntries(group.noMessage, group.recorded, group.summary) };
}
// Where the error is when WIRE's words that its text is missing aren't true: in a returned entry.
const inEntries = (...texts) => { const entryNote = pointerIn(...texts); return entryNote && { entryNote }; };

// A same-day count isn't an identity. Never substitute the first of several possible errors.
function fullGroup(read, group) {
    const recorded = recordedOf(group);
    const candidates = [...(read?.groups ?? []), ...(read?.otherGroups ?? [])].filter(item =>
        item.tool === group.tool && (item.operation ?? null) === (group.operation ?? null) && item.kind === group.kind
        && item.when === group.when && item.count === group.count && (!recorded || recordedOf(item) === recorded)
        && (group.httpStatus == null || item.httpStatus === group.httpStatus));
    return candidates.length === 1 ? candidates[0] : null;
}

// The days a group's "when" names ("Oct 27", "Nov 10 to Dec 1", "Nov 9–Nov 23, 2026", "Dec 9, 2025 to Dec 9, 2026"), as dates
// inside the period, or null. A day without its year takes the year of the next day named with one, else the one inside the period.
const MONTH_NUMBERS = { Jan: 1, Feb: 2, Mar: 3, Apr: 4, May: 5, Jun: 6, Jul: 7, Aug: 8, Sep: 9, Oct: 10, Nov: 11, Dec: 12 };
export function spanIn(when, period) {
    const days = [...String(when ?? "").matchAll(/\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) (\d{1,2})\b(?:, (\d{4})\b)?/g)];
    for (let index = days.length - 2; index >= 0; index--) days[index][3] ??= days[index + 1][3];
    const iso = ([, month, day, named]) => (named ? [named] : [period.to.slice(0, 4), period.from.slice(0, 4)])
        .map(year => `${year}-${String(MONTH_NUMBERS[month]).padStart(2, "0")}-${day.padStart(2, "0")}`).find(date => date >= period.from && date <= period.to) ?? null;
    const from = days.length ? iso(days[0]) : null, to = days.length ? iso(days.at(-1)) : null;
    return from && to && from <= to ? { from, to } : null;
}

// Today on this computer's clock, as WIRE's agent tools read it.
const today = (now = new Date()) => new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit" }).format(now);

// Calendar periods by name, on WIRE's calendar: weeks start on Monday, a "this" period runs to today.
export const NAMED_PERIODS = Object.freeze(["this week", "last week", "this month", "last month", "this quarter", "last quarter", "this year", "last year"]);
function namedRange(name, day) {
    const y = Number(day.slice(0, 4)), m = Number(day.slice(5, 7));
    const iso = (year, month, date) => `${year}-${String(month).padStart(2, "0")}-${String(date).padStart(2, "0")}`;
    const lastOf = (year, month) => new Date(Date.UTC(year, month, 0)).getUTCDate();
    const monday = shiftDay(day, -((new Date(`${day}T12:00:00Z`).getUTCDay() + 6) % 7));
    const q = Math.floor((m - 1) / 3) * 3 + 1;
    const [pm, py] = m === 1 ? [12, y - 1] : [m - 1, y], [pq, pqy] = q === 1 ? [10, y - 1] : [q - 3, y];
    return {
        "this week": { from: monday, to: day }, "last week": { from: shiftDay(monday, -7), to: shiftDay(monday, -1) },
        "this month": { from: iso(y, m, 1), to: day }, "last month": { from: iso(py, pm, 1), to: iso(py, pm, lastOf(py, pm)) },
        "this quarter": { from: iso(y, q, 1), to: day }, "last quarter": { from: iso(pqy, pq, 1), to: iso(pqy, pq + 2, lastOf(pqy, pq + 2)) },
        "this year": { from: iso(y, 1, 1), to: day }, "last year": { from: iso(y - 1, 1, 1), to: iso(y - 1, 12, 31) },
    }[name] ?? null;
}

// Any period a person can name: a calendar period by name, the last N days, a from-to range, "since" a date (to today)
// or "until" a date (30 days ending on it).
export function deckRange({ period, days, from, to } = {}, now = new Date(), day = today(now)) {
    if (period) { const named = namedRange(String(period).toLowerCase(), day); if (named) return named; }
    if (from && to) return { from, to };
    if (from) return { from, to: day > from ? day : from };
    if (to) return { from: shiftDay(to, -29), to };
    return { days: days ?? 30 };
}

// One entry per kind of failure in the failure groups: its calls and the tools behind them, largest first. Its label is
// WIRE's name for that kind, from its pattern list or the group's own title.
function kindsOf(groups, labels) {
    const kinds = new Map();
    for (const group of groups) {
        const kind = kinds.get(group.kind) ?? { kind: group.kind, label: labels[group.kind] ?? group.kindTitle ?? "Other recorded error", calls: 0, tools: new Map() };
        kind.calls += group.count;
        kind.tools.set(group.tool, (kind.tools.get(group.tool) ?? 0) + group.count);
        kinds.set(group.kind, kind);
    }
    return [...kinds.values()].sort((a, z) => z.calls - a.calls || a.label.localeCompare(z.label))
        .map(({ tools, ...kind }) => ({ ...kind, tools: [...tools].sort((a, z) => z[1] - a[1]).map(([tool, calls]) => ({ tool, calls })) }));
}

// What WIRE recorded after a problem no later call completed for, from its pattern's own reason: "none" (the same tool and
// operation wasn't called again), "failed" (it was called again and no later call completed, with WIRE's share when it gives one),
// or null when a later call completed. What was recorded, never why: a later call isn't said to be a retry.
export function laterOf(item) {
    const why = String(item?.severityWhy ?? "");
    if (!/^no later call/i.test(why)) return null;
    const again = /; it was called again(.*)$/i.exec(why);
    // Without WIRE's clause on whether it was called again, only that no later call completed.
    return again ? { later: "failed", share: again[1].trim() || null } : /; it wasn['’]t called again/i.test(why) ? { later: "none", share: null } : { later: "unknown", share: null };
}

// What the user can do about the period's failures: WIRE's own step for each kind of failure (the one every failure line gives),
// once per step, with the calls it covers, the kinds behind it, and the calls with no later completed call: those whose tool and
// operation weren't called again (`notAgain`), those called again with none completed (`againFailed`) and those WIRE said neither of (`noLater`).
function stepsOf(groups, patterns, kinds) {
    const label = kind => kinds.find(item => item.kind === kind)?.label ?? "Other recorded error";
    const steps = new Map(), sharedStep = item => kindStep(item, false, true);
    for (const group of groups) {
        const step = sharedStep(group), entry = steps.get(step) ?? { step: kindStep(group), calls: 0, kinds: [], notAgain: 0, againFailed: 0, noLater: 0 };
        entry.calls += group.count ?? 0;
        if (entry.calls > 1) entry.step = step;
        if (!entry.kinds.includes(label(group.kind))) entry.kinds.push(label(group.kind));
        steps.set(step, entry);
    }
    for (const item of patterns) {
        const after = laterOf(item);
        if (after && steps.has(sharedStep(item))) steps.get(sharedStep(item))[{ none: "notAgain", failed: "againFailed" }[after.later] ?? "noLater"] += item.calls ?? 0;
    }
    return [...steps.values()].sort((a, z) => z.calls - a.calls || a.step.localeCompare(z.step));
}

export async function collectFindings(evidence, input = {}, now = new Date()) {
    const range = deckRange(input, now, evidence.thisWeek?.().to);
    // Exactly the period asked: the per-period reads, never the answer tools' swap of a nearly empty period for another one.
    const query = (evidence.queryPeriod ?? evidence.query).bind(evidence), trendsOf = (evidence.trendsPeriod ?? evidence.trends).bind(evidence);
    // Every failure group, from every page WIRE splits a busy period's failures into.
    const allFailures = async input => {
        const first = await evidence.findFailures(input);
        const otherGroups = [...(first.otherGroups ?? [])];
        for (let page = first.pages?.next; page; ) {
            const next = await evidence.findFailures({ ...input, page });
            otherGroups.push(...(next.otherGroups ?? []), ...(next.groups ?? []));
            page = next.pages?.next && next.pages.next > page ? next.pages.next : null;
        }
        return { ...first, otherGroups };
    };
    // One read at a time, so a deck never takes more of WIRE's connections than one answer does.
    const reads = [
        () => query({ ...range }),
        () => query({ ...range, groupBy: "workload" }),
        () => query({ ...range, groupBy: "tool" }),
        () => allFailures({ ...range }),
        () => evidence.evalPatterns({ ...range }),
        () => trendsOf({ ...range, measures: ["problems"] }),
        // Failed calls per day, counted from WIRE's call rows: complete for any period length.
        () => trendsOf({ ...range, splitBy: "outcome", bucket: "day" }),
        // Failed calls only: WIRE's problem kinds also cover calls with no result or an empty one, which didn't fail.
        () => evidence.evalPatterns({ ...range, kind: "failed" }),
    ];
    const results = [];
    for (const read of reads) results.push(await read());
    const [overall, byService, byTool, failures, patterns, trends, daily, failedKinds] = results;
    const period = overall.period;
    if (!period?.from || !DAY.test(period.from) || !DAY.test(period.to)) throw new Error("WIRE didn't return the period it counted.");
    // Every read must cover the period asked; a deck for other days is never saved.
    const asked = range.from ? range : period;
    for (const read of [overall, byService, byTool, failures, patterns, trends, daily, failedKinds]) {
        if (read?.asked || (read?.period && (read.period.from !== asked.from || read.period.to !== asked.to))) throw new Error(`WIRE answered for different days than ${asked.from} to ${asked.to}, so no deck was saved.`);
    }
    const totals = totalsOf(overall);
    const visibleOnly = Boolean(overall.visibleOnly);

    // The same number of days just before, for the change in the success rate.
    const length = daysBetween(period.from, period.to);
    const before = await query({ from: shiftDay(period.from, -length), to: shiftDay(period.from, -1) });
    const baselineTotals = totalsOf(before);
    const baseline = baselineTotals ? { from: before.period.from, to: before.period.to, ...baselineTotals } : null;

    const problem = trends?.measures?.problems?.overall?.[0] ?? null;
    const interactions = trends?.totals?.interactions ?? patterns?.interactions ?? null;

    // Every failure group with its recorded error. Groups WIRE listed only in brief are read again for their own tool,
    // where they fit in full.
    const groups = [...(failures.groups ?? []), ...(failures.otherGroups ?? [])];
    // A group WIRE listed only in brief has no codes or status: its own tool's read has them.
    const missing = [...new Set(groups.filter(group => !recordedOf(group) || (!group.messageRecorded && !Array.isArray(group.codes))).map(group => group.tool).filter(Boolean))];
    const perTool = new Map();
    for (const tool of missing) perTool.set(tool, await allFailures({ ...range, tool }).catch(() => null));
    const failureGroups = groups.map(group => {
        const full = group.messageRecorded || Array.isArray(group.codes) && recordedOf(group) ? group : fullGroup(perTool.get(group.tool), group) ?? group;
        return { [ADVICE]: group[ADVICE], [WORDS]: group[WORDS], tool: group.tool, operation: group.operation ?? null, kind: group.kind ?? "unknown", kindTitle: full.kindTitle ?? group.kindTitle ?? null, count: group.count, when: group.when ?? null,
            httpStatus: full.httpStatus ?? null, codes: full.codes ?? [], recorded: recordedOf(full) ?? recordedOf(group), noMessage: full.message || !full.noMessage ? null : plain(full.noMessage), ...retained(full) };
    });
    // A group still without its record (WIRE lists many in brief over a long period) is read again for its own tool and
    // days alone, where it fits in full, so its code or status is never lost.
    const ownDays = new Map();
    for (const group of failureGroups) {
        if (group.recorded || group.codes.length || group.httpStatus) continue;
        const span = spanIn(group.when, period);
        if (!span) continue;
        const key = `${group.tool}|${span.from}|${span.to}`;
        if (!ownDays.has(key)) ownDays.set(key, await allFailures({ ...span, tool: group.tool }).catch(() => null));
        const read = ownDays.get(key);
        const full = fullGroup(read, group);
        if (full && Array.isArray(full.codes) && recordedOf(full)) Object.assign(group, { kindTitle: group.kindTitle ?? full.kindTitle ?? null, httpStatus: full.httpStatus ?? null, codes: full.codes,
            recorded: recordedOf(full), noMessage: full.message || !full.noMessage ? null : plain(full.noMessage), ...retained(full) });
    }
    // Every problem pattern WIRE found, in WIRE's ranking order, with its severity and strength.
    const ranked = [...(patterns.patterns ?? [])];
    const total = ranked.length + (patterns.morePatterns?.count ?? 0);
    const ids = Array.from({ length: total }, (_, index) => `P${index + 1}`);
    const details = [];
    for (let at = 0; at < ids.length; at += 5) details.push(...((await evidence.evalPatterns({ ...range, details: ids.slice(at, at + 5) })).details ?? []));
    const order = new Map(ranked.map((row, index) => [row.id, index]));
    const rowOf = new Map(ranked.map(row => [row.id, row]));
    const patternWords = item => item.recorded?.length === 1 ? elsewhereOf({ ...item, message: item.recorded[0].quoted ? item.recorded[0].recorded : null }) : null;
    // A hidden call could be the later one, so with any activity hidden nothing is said about later calls.
    const allPatterns = details.map(item => ({
        [ADVICE]: item[ADVICE], [WORDS]: item[WORDS], id: item.id, kind: item.kind, tool: item.tool, operation: item.operation ?? null, service: item.service ?? null,
        recordedAs: item.recordedAs ? plain(item.recordedAs) : null, recorded: item.recorded?.length === 1 ? plain(item.recorded[0].recorded) : null, ...(item.recorded?.length === 1 && item.recorded[0].quoted && { quoted: true }), ...(patternWords(item) && { elsewhere: patternWords(item) }), ...inEntries(item.recordedAs, ...(item.recorded ?? []).map(reason => reason.recorded)),
        ...(item.recorded?.length > 1 && { mixedErrors: true }), calls: item.calls, phrase: item.share?.phrase ?? null, when: item.when ?? null,
        severity: item.severity ?? rowOf.get(item.id)?.severity ?? null, severityWhy: visibleOnly ? null : item.severityWhy ?? rowOf.get(item.id)?.severityWhy ?? null,
        strength: item.strength ?? rowOf.get(item.id)?.strength ?? null, afterward: visibleOnly ? null : item.afterward ?? null,
    })).sort((a, b) => (order.get(a.id) ?? 99) - (order.get(b.id) ?? 99) || Number(a.id.slice(1)) - Number(b.id.slice(1)));

    // A group WIRE recorded by its codes alone ("Recorded …", no message) takes the reason its text is missing from
    // WIRE's pattern for the same calls, so the same failure reads the same on every slide.
    for (const group of failureGroups) {
        if (group.message || group.noMessage || !/^Recorded /.test(group.recorded ?? "")) continue;
        const matches = allPatterns.filter(item => item.tool === group.tool && item.operation === group.operation && item.kind === group.kind && item.when === group.when && item.calls === group.count);
        if (matches.length !== 1 || matches[0].mixedErrors) continue;
        const same = matches[0];
        const said = /the error text (wasn['’]t saved|was excluded for privacy)/i.exec(`${same?.recorded ?? ""} ${same?.recordedAs ?? ""}`);
        if (said) Object.assign(group, { noMessage: said[0] }, same.entryNote && { entryNote: same.entryNote });
    }

    // Failed calls on every day of the period, oldest first, days without activity at 0.
    const failedOn = new Map();
    for (const series of daily?.series ?? []) for (const point of series.points ?? []) failedOn.set(point.bucket, (failedOn.get(point.bucket) ?? 0) + (point.failed ?? 0));
    const timeline = Array.from({ length }, (_, index) => {
        const date = shiftDay(period.from, index);
        return { date, failedCalls: failedOn.get(date) ?? 0 };
    });
    // The days must add up to the period's failed calls; otherwise the timeline isn't shown.
    const dailyComplete = totals ? timeline.reduce((sum, day) => sum + day.failedCalls, 0) === totals.failed : false;

    const services = (byService.groups ?? byService.visibleOnly?.byService ?? []).map(group => ({
        label: group.label, category: group.category ?? group.label, calls: group.calls, succeeded: group.succeeded, failed: group.failed,
        successPercent: group.successPercent ?? tenth(group.succeeded / group.calls * 100), typical: group.typical ?? null, slowest: group.slowest5Percent ?? null }));
    const tools = (byTool.groups ?? byTool.visibleOnly?.byTool ?? []).map(group => ({ label: group.label, calls: group.calls, succeeded: group.succeeded,
        failed: group.failed, successPercent: group.successPercent ?? tenth(group.succeeded / group.calls * 100), typical: group.typical ?? null }));

    // The period's last day is still under way when it is today on WIRE's clock (its time zone): its counts aren't final.
    const todayThere = new Intl.DateTimeFormat("en-CA", { timeZone: period.timeZone || undefined, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
    const otherDays = { "last week": 7, "last month": 30 }[input.period?.toLowerCase()];
    return {
        period: { from: period.from, to: period.to, timeZone: period.timeZone },
        periodWords: NAMED_PERIODS.includes(input.period?.toLowerCase()) ? input.period[0].toUpperCase() + input.period.slice(1).toLowerCase()
            : `${range.days || period.to === todayThere ? "Last " : ""}${length} day${length === 1 ? "" : "s"}`,
        ...(otherDays && { alternative: { days: otherDays, from: shiftDay(todayThere, 1 - otherDays), to: todayThere } }),
        ...(period.from <= todayThere && todayThere <= period.to && { openDay: todayThere }),
        visibleOnly,
        ...(overall.unreadChats && { unreadChats: overall.unreadChats }),
        totals,
        interactions,
        failedPhrase: totals ? phrase(totals.failed, totals.calls, "Work IQ tool calls") : null,
        baseline,
        baselineEmpty: (before.totals ?? before.visibleOnly?.totals)?.calls === 0,
        change: baseline && totals ? tenth(totals.successPercent - baseline.successPercent) : null,
        problems: problem && problem.eligible ? { interactions: problem.interactions ?? problem.count, of: problem.eligible,
            phrase: phrase(problem.interactions ?? problem.count, problem.eligible, "interactions") } : null,
        // What happened after a problem, only when there was one (WIRE's phrases have no percentage when nothing failed). Counted over the
        // interactions with a failed call, the same ones the problem card beside it counts, not every problem kind.
        after: problem?.interactions ? { followUp: failedKinds.afterProblems?.followUpInRequest ?? null, completedLater: failedKinds.afterProblems?.sameCallCompletedLater ?? null } : {},
        services, tools,
        kindLabels: Object.fromEntries((patterns.byKind ?? []).map(kind => [kind.kind, kind.label])),
        // The kinds of failure, built from the same failure groups the cards list, so a card's count always equals its errors.
        kinds: kindsOf(failureGroups, Object.fromEntries((failedKinds.byKind ?? []).map(kind => [kind.kind, kind.label]))),
        steps: stepsOf(failureGroups, allPatterns, kindsOf(failureGroups, Object.fromEntries((failedKinds.byKind ?? []).map(kind => [kind.kind, kind.label])))),
        failureGroups,
        patterns: allPatterns,
        days: timeline, dailyComplete,
        wireUrl: failures.wireUrl ?? null,
    };
}
