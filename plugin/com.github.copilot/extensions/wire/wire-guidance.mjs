// What the WIRE agent should say around a tool result, decided here rather than by the model, so every
// interpretation, alternative and next prompt is one WIRE can actually answer:
// - responseType: value, clarification, rejection (WIRE correctly can't do this) or error (something broke);
// - reading: how WIRE read the request, plus close alternatives (assume, expose, recover);
// - suggestions: one to three prompts the user can paste next, each answerable by a WIRE tool.
// Built only from the request and the result's visible data; never about hidden activity.

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const label = day => DAY.test(day ?? "") ? new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", day: "numeric" }).format(new Date(`${day}T00:00:00Z`)) : null;
const shift = (day, delta) => { const date = new Date(`${day}T00:00:00Z`); date.setUTCDate(date.getUTCDate() + delta); return date.toISOString().slice(0, 10); };
const span = period => period?.from && period?.to ? Math.round((Date.parse(`${period.to}T00:00:00Z`) - Date.parse(`${period.from}T00:00:00Z`)) / 86400000) + 1 : null;
const range = period => period?.from && period?.to ? (period.from === period.to ? label(period.from) : `${label(period.from)} to ${label(period.to)}`) : "all recorded activity";
const dayOf = (iso, timeZone) => iso && timeZone ? new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso)) : null;
const take = list => list.filter(Boolean).slice(0, 3);

// "The last N days" can also mean the previous calendar week; offer it when the request was a rolling 7 days.
function calendarWeek(input, period, ask) {
    if (input.from || input.to || (input.days ?? 7) !== 7 || !period?.to) return null;
    const weekday = new Date(`${period.to}T00:00:00Z`).getUTCDay();
    const sunday = shift(period.to, -(weekday === 0 ? 7 : weekday)), monday = shift(sunday, -6);
    return { reading: `the calendar week ${range({ from: monday, to: sunday })}`, prompt: ask({ from: monday, to: sunday }) };
}
const rolling = (input, period) => !input.from && !input.to ? ` ("last ${input.days ?? 7} days" counts today as one of them)` : "";

const guides = {
    wire_find_failures(input, result) {
        const period = result.period;
        const failures = `What failed in Work IQ from ${label(period.from)} to ${label(period.to)}?`;
        const alternatives = [
            { reading: "interactions with any problem, counted per day", prompt: `How did my Work IQ problems trend from ${label(period.from)} to ${label(period.to)}?` },
            { reading: "calls that have no recorded result", prompt: `Which Work IQ calls had no recorded result from ${label(period.from)} to ${label(period.to)}?` },
            calendarWeek(input, period, week => `What failed in Work IQ from ${label(week.from)} to ${label(week.to)}?`),
        ].filter(Boolean);
        const top = result.groups?.[0];
        const n = span(period);
        return {
            reading: { interpretation: `Failed Work IQ tool calls (recorded outcome "failure"), ${range(period)}, ${period.timeZone}${rolling(input, period)}.`, alternatives },
            suggestions: take([
                top && `Why did ${top.tool} fail on ${label(dayOf(top.latest, period.timeZone))}?`,
                n && `Compare my Work IQ reliability ${n === 1 ? `on ${label(shift(period.from, -1))} with ${label(period.from)}` : `from ${label(shift(period.from, -n))} to ${label(shift(period.from, -1))} with ${label(period.from)} to ${label(period.to)}`}.`,
                !top && `Which Work IQ tools did I use most from ${label(period.from)} to ${label(period.to)}, and how well did each work?`,
            ]).filter(prompt => prompt !== failures),
        };
    },

    wire_query(input, result) {
        const period = result.period;
        const groups = result.visibleOnly ? result.visibleOnly.byTool : result.groups ?? [];
        const failing = groups.filter(group => group.failed > 0).sort((a, b) => b.failed - a.failed)[0];
        const top = groups[0];
        return {
            reading: { interpretation: `${result.countUnit ?? "Work IQ tool calls"} (${result.layer ?? "tool"} layer), ${range(period)}, ${period.timeZone}${rolling(input, period)}. A completed call isn't necessarily a correct answer.`,
                alternatives: [calendarWeek(input, period, week => `Which Work IQ tools did I use most from ${label(week.from)} to ${label(week.to)}?`)].filter(Boolean) },
            suggestions: take([
                failing && (result.groupBy ?? "tool") === "tool" && `What failed in ${failing.label} from ${label(period.from)} to ${label(period.to)}?`,
                top && `How did my Work IQ activity change day by day from ${label(period.from)} to ${label(period.to)}?`,
            ]),
        };
    },

    wire_trends(input, result) {
        const period = result.period;
        if (result.series) {
            const busiest = result.series.find(series => series.label !== "Other");
            const failing = [...result.series].filter(series => series.label !== "Other")
                .sort((x, y) => y.points.reduce((s, p) => s + p.failed, 0) - x.points.reduce((s, p) => s + p.failed, 0))[0];
            const failed = failing?.points.reduce((s, p) => s + p.failed, 0) ?? 0;
            return {
                reading: { interpretation: `Work IQ tool calls by ${result.splitBy}, per ${result.bucket}${result.bucket === "week" ? " (weeks start Monday)" : ""}, ${range(period)}, ${period.timeZone}: one series per ${result.splitBy}, the busiest eight plus Other.`,
                    alternatives: [result.bucket === "day" ? "week" : "day"].map(other => ({ reading: `per ${other}`, prompt: `Show my Work IQ calls by ${result.splitBy} per ${other} from ${label(period.from)} to ${label(period.to)}.` })) },
                suggestions: take([
                    failed > 0 && result.splitBy === "tool" && `What failed in ${failing.label} from ${label(period.from)} to ${label(period.to)}?`,
                    busiest && result.series.length > 1 && result.splitBy === "tool" && `Compare ${busiest.label} with ${result.series.find(series => series !== busiest && series.label !== "Other")?.label} from ${label(period.from)} to ${label(period.to)}.`,
                    result.splitBy !== "outcome" && `Show my Work IQ calls by outcome per ${result.bucket} from ${label(period.from)} to ${label(period.to)}.`,
                ]).filter(prompt => !/undefined/.test(prompt)),
            };
        }
        const problemDays = result.visibleOnly?.daily?.map(day => ({ date: day.date, count: day.failedCalls }))
            ?? (result.measures?.problems?.daily ?? []).map(day => ({ date: day.date, count: day.values?.[0]?.count ?? 0 }));
        const worst = [...problemDays].sort((a, b) => (b.count ?? 0) - (a.count ?? 0))[0];
        const units = { problems: "interactions with a problem", rhythm: "tool calls per day", usage: "tokens per interaction" };
        const chosen = Object.keys(result.measures ?? {});
        const partial = Object.values(result.measures ?? {}).some(measure => measure.daily?.at(-1)?.complete === false);
        return {
            reading: { interpretation: `${chosen.length ? chosen.map(measure => units[measure] ? `${measure}: ${units[measure]}` : measure).join("; ") : "Calls, failed calls and interactions per day"}, ${range(period)}, ${period.timeZone}.${partial ? " The last day isn't complete yet." : ""}`,
                alternatives: chosen.includes("problems") ? [{ reading: "failed calls rather than interactions", prompt: `What failed in Work IQ from ${label(period.from)} to ${label(period.to)}?` }] : [] },
            suggestions: take([
                worst?.count > 0 && `What failed in Work IQ on ${label(worst.date)}?`,
                `Which Work IQ tools did I use most from ${label(period.from)} to ${label(period.to)}, and how well did each work?`,
            ]),
        };
    },

    wire_compare_periods(input, result) {
        const { baseline, later } = result;
        const lengths = [span(baseline), span(later)];
        return {
            reading: { interpretation: `${range(baseline)} against ${range(later)}, ${result.timeZone}. Rate changes are in percentage points.${lengths[0] !== lengths[1] ? ` The periods differ in length (${lengths[0]} and ${lengths[1]} days), so compare rates, not counts.` : ""}`, alternatives: [] },
            suggestions: take([
                later?.totals?.failed > 0 && `What failed in Work IQ from ${label(later.from)} to ${label(later.to)}?`,
                `How did my Work IQ activity change day by day from ${label(baseline.from)} to ${label(later.to)}?`,
            ]),
        };
    },

    wire_compare(input, result) {
        const name = (side, fallback) => side.label ?? (Object.entries(side.filters ?? {}).map(([key, value]) => `${key} ${[].concat(value).join(", ")}`).join("; ") || fallback);
        const { a, b } = result;
        const worse = (b.totals?.successPercent ?? 100) < (a.totals?.successPercent ?? 100) ? b : a;
        const tool = worse.filters?.tools?.[0];
        return {
            reading: { interpretation: `${name(a, "side A")} (${range(a.period)}) against ${name(b, "side B")} (${range(b.period)}), counted in Work IQ tool calls, ${a.period.timeZone}. Rate differences are in percentage points.`,
                alternatives: [] },
            suggestions: take([
                worse.totals?.failed > 0 && `What failed in ${tool ?? "Work IQ"} from ${label(worse.period.from)} to ${label(worse.period.to)}?`,
                `How did my Work IQ problems trend from ${label(a.period.from < b.period.from ? a.period.from : b.period.from)} to ${label(a.period.to > b.period.to ? a.period.to : b.period.to)}?`,
            ]),
        };
    },

    wire_get_interaction(input, result) {
        const day = DAY.test(result.recordedAt?.slice(0, 10) ?? "") ? dayOf(result.recordedAt, result.timeZone) : null;
        const tools = [...new Set((result.calls ?? []).map(call => call.tool).filter(Boolean))];
        const failed = (result.calls ?? []).filter(call => call.outcome === "failure");
        return {
            suggestions: take([
                failed.length && day && `What else failed in Work IQ on ${label(day)}?`,
                tools[0] && day && `How did my ${tools[0]} calls go from ${label(shift(day, -6))} to ${label(day)}?`,
            ]),
        };
    },

    wire_collection_status(input, result) {
        const last = result.status?.lastNewDataAt?.slice(0, 10);
        return { suggestions: take([DAY.test(last ?? "") && `Which Work IQ tools did I use most from ${label(shift(last, -6))} to ${label(last)}, and how well did each work?`]) };
    },
};

// Rejections are WIRE correctly refusing something; errors are something that broke.
const REJECTIONS = {
    interaction_hidden: [],
    compare_needs_wire: ["Compare only GitHub Copilot activity", "Open Compare in WIRE"],
    compare_unsupported_dimension: ["See how each response model's interactions changed over time with WIRE Trends' models measure (wire_trends, measures [\"models\"])",
        "Compare the tools or services those requests used with wire_compare"],
    interaction_not_found: ["Find it by its date with wire_find_failures, or by words from it with wire_search"],
    call_not_found: ["Read the whole interaction with wire_get_interaction"],
    draft_exists: ["Add to that draft by its id"],
    draft_not_found: ["List the drafts with wire_report_drafts"],
};

export function rejectionOf(error) {
    return Object.hasOwn(REJECTIONS, error?.code)
        ? { responseType: "rejection", code: error.code, message: error.message, alternatives: REJECTIONS[error.code] }
        : null;
}

// One tool call as the model sees it. Failures explain themselves: what happened, WIRE's own reason
// word for word and what the user can do, instead of a generic error.
export async function toolResult(tool, input, run) {
    try {
        return { textResultForLlm: JSON.stringify(guide(tool, input, await run())), resultType: "success" };
    } catch (error) {
        // A rejection is WIRE correctly refusing; it isn't presented as a failed tool call.
        const rejection = rejectionOf(error);
        if (rejection) return { textResultForLlm: JSON.stringify(rejection), resultType: "success" };
        const reason = error?.code ? `${error.code}: ${error.message}` : "WIRE couldn't answer this request.";
        return { textResultForLlm: JSON.stringify({ responseType: "error", message: reason,
            ...(typeof error?.recorded === "string" && { recorded: error.recorded }), ...(typeof error?.next === "string" && { next: error.next }) }), resultType: "failure" };
    }
}

export function guide(tool, input, result) {
    if (!result || typeof result !== "object" || Array.isArray(result)) return result;
    const responseType = result.responseType ?? "value";
    const extra = responseType === "value" ? guides[tool]?.(input ?? {}, result) ?? {} : {};
    const suggestions = (extra.suggestions ?? []).filter(Boolean);
    return { responseType, ...result, ...(extra.reading && { reading: extra.reading }), ...(suggestions.length && { suggestions }) };
}
