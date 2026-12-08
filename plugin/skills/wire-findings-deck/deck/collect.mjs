// Gathers a findings deck's facts from the same WIRE evidence reads the WIRE agent's tools make (wire_query,
// wire_trends, wire_find_failures and wire_eval_patterns), so every figure on a slide is one those tools return.
// The deck carries no prompt text, chat names, models or request IDs: only tools, operations, services, dates,
// counts, durations and recorded errors.

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const shiftDay = (day, by) => new Date(Date.parse(`${day}T12:00:00Z`) + by * 86400000).toISOString().slice(0, 10);
const daysBetween = (from, to) => Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86400000) + 1;
const tenth = value => Math.round(value * 10) / 10;
// WIRE's own phrase shape: percentage first, then the count of the true denominator.
export const phrase = (part, whole, unit) => `${tenth(part / whole * 100).toLocaleString("en-US")}% (${part} of ${whole} ${unit})`;
// A Markdown link in WIRE's text reads as its label on a slide.
const plain = text => typeof text === "string" ? text.replace(/\s*\[([^\]]+)\]\([^)]+\)/g, "").trim() : null;

function totalsOf(result) {
    const totals = result?.totals ?? result?.visibleOnly?.totals ?? null;
    if (!totals?.calls) return null;
    const successPercent = totals.successPercent ?? tenth(totals.succeeded / totals.calls * 100);
    return { calls: totals.calls, succeeded: totals.succeeded, failed: totals.failed, successPercent,
        phrase: phrase(totals.succeeded, totals.calls, "Work IQ tool calls") };
}

// The recorded error a group carries, as WIRE wrote it; a code WIRE kept without its text says so.
function recordedOf(group) {
    if (group.message) return group.message;
    if (group.recorded) return group.recorded;
    if (group.codes?.length) return `Code ${group.codes.join(", ")}; ${group.noMessage ?? "no message recorded"}.`;
    return group.summary ?? null;
}

export async function collectFindings(evidence, { days, from, to } = {}) {
    const range = from || to ? { from, to } : { days: days ?? 30 };
    const [overall, byService, byTool, failures, patterns, trends, failedKinds] = await Promise.all([
        evidence.query({ ...range }),
        evidence.query({ ...range, groupBy: "workload" }),
        evidence.query({ ...range, groupBy: "tool" }),
        evidence.findFailures({ ...range }),
        evidence.evalPatterns({ ...range }),
        evidence.trends({ ...range, measures: ["problems"] }),
        // Failed calls only: WIRE's problem kinds also cover calls with no result or an empty one, which didn't fail.
        evidence.evalPatterns({ ...range, kind: "failed" }),
    ]);
    const period = overall.period;
    if (!period?.from || !DAY.test(period.from) || !DAY.test(period.to)) throw new Error("WIRE didn't return the period it counted.");
    const totals = totalsOf(overall);
    const visibleOnly = Boolean(overall.visibleOnly);

    // The same number of days just before, for the change in the success rate.
    const length = daysBetween(period.from, period.to);
    const before = await evidence.query({ from: shiftDay(period.from, -length), to: shiftDay(period.from, -1) });
    const baselineTotals = totalsOf(before);
    const baseline = baselineTotals ? { from: before.period.from, to: before.period.to, ...baselineTotals } : null;

    const problem = trends?.measures?.problems?.overall?.[0] ?? null;
    const interactions = trends?.totals?.interactions ?? patterns?.interactions ?? null;

    // Every failure group with its recorded error. Groups WIRE listed only in brief are read again for their own tool,
    // where they fit in full.
    const groups = [...(failures.groups ?? []), ...(failures.otherGroups ?? [])];
    // A group WIRE listed only in brief has no codes or status: its own tool's read has them.
    const missing = [...new Set(groups.filter(group => !recordedOf(group) || !Array.isArray(group.codes)).map(group => group.tool).filter(Boolean))];
    const perTool = new Map(await Promise.all(missing.map(async tool => [tool, await evidence.findFailures({ ...range, tool }).catch(() => null)])));
    const failureGroups = groups.map(group => {
        const full = Array.isArray(group.codes) && recordedOf(group) ? group
            : [...(perTool.get(group.tool)?.groups ?? []), ...(perTool.get(group.tool)?.otherGroups ?? [])]
                .find(item => (item.operation ?? null) === (group.operation ?? null) && item.kind === group.kind && item.when === group.when && item.count === group.count) ?? group;
        return { tool: group.tool, operation: group.operation ?? null, kind: group.kind ?? "unknown", count: group.count, when: group.when ?? null,
            httpStatus: full.httpStatus ?? null, codes: full.codes ?? [], recorded: recordedOf(full) ?? recordedOf(group) };
    });
    // Every problem pattern WIRE found, in WIRE's ranking order, with its severity and strength.
    const ranked = [...(patterns.patterns ?? [])];
    const total = ranked.length + (patterns.morePatterns?.count ?? 0);
    const ids = Array.from({ length: total }, (_, index) => `P${index + 1}`);
    const details = [];
    for (let at = 0; at < ids.length; at += 5) details.push(...((await evidence.evalPatterns({ ...range, details: ids.slice(at, at + 5) })).details ?? []));
    const order = new Map(ranked.map((row, index) => [row.id, index]));
    const rowOf = new Map(ranked.map(row => [row.id, row]));
    const allPatterns = details.map(item => ({
        id: item.id, kind: item.kind, tool: item.tool, operation: item.operation ?? null, service: item.service ?? null,
        recordedAs: item.recordedAs ?? null, recorded: item.recorded?.[0]?.recorded ?? null, calls: item.calls, phrase: item.share?.phrase ?? null, when: item.when ?? null,
        severity: item.severity ?? rowOf.get(item.id)?.severity ?? null, severityWhy: item.severityWhy ?? rowOf.get(item.id)?.severityWhy ?? null,
        strength: item.strength ?? rowOf.get(item.id)?.strength ?? null, afterward: item.afterward ?? null,
    })).sort((a, b) => (order.get(a.id) ?? 99) - (order.get(b.id) ?? 99) || Number(a.id.slice(1)) - Number(b.id.slice(1)));

    // Failed calls on every day of the period, oldest first, days without activity at 0.
    const daily = new Map((trends?.measures?.problems?.daily ?? []).map(day => [day.date, day.values?.[0] ?? {}]));
    const timeline = Array.from({ length }, (_, index) => {
        const date = shiftDay(period.from, index), value = daily.get(date) ?? {};
        return { date, failedCalls: value.failedCalls ?? 0, interactions: value.eligible ?? 0 };
    });

    const services = (byService.groups ?? byService.visibleOnly?.byService ?? []).map(group => ({
        label: group.label, category: group.category ?? group.label, calls: group.calls, succeeded: group.succeeded, failed: group.failed,
        successPercent: group.successPercent ?? tenth(group.succeeded / group.calls * 100), typical: group.typical ?? null, slowest: group.slowest5Percent ?? null }));
    const tools = (byTool.groups ?? byTool.visibleOnly?.byTool ?? []).map(group => ({ label: group.label, calls: group.calls, succeeded: group.succeeded,
        failed: group.failed, successPercent: group.successPercent ?? tenth(group.succeeded / group.calls * 100), typical: group.typical ?? null }));

    return {
        period: { from: period.from, to: period.to, timeZone: period.timeZone },
        visibleOnly,
        totals,
        interactions,
        failedPhrase: totals ? phrase(totals.failed, totals.calls, "Work IQ tool calls") : null,
        baseline,
        change: baseline && totals ? tenth(totals.successPercent - baseline.successPercent) : null,
        problems: problem && problem.eligible ? { interactions: problem.interactions ?? problem.count, of: problem.eligible,
            phrase: phrase(problem.interactions ?? problem.count, problem.eligible, "interactions") } : null,
        after: { followUp: patterns.afterProblems?.followUpInRequest ?? null, completedLater: patterns.afterProblems?.sameCallCompletedLater ?? null },
        unreadChats: plain(overall.unreadChats),
        services, tools,
        kindLabels: Object.fromEntries((patterns.byKind ?? []).map(kind => [kind.kind, kind.label])),
        kinds: (failedKinds.byKind ?? []).map(kind => ({ label: kind.label, kind: kind.kind, calls: kind.calls, phrase: kind.phrase,
            tools: (kind.tools ?? []).map(item => ({ tool: item.tool, calls: item.calls })) })),
        failureGroups,
        patterns: allPatterns,
        days: timeline,
        wireUrl: failures.wireUrl ?? null,
    };
}
