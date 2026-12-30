// The date and time a person gives for a request, on their own clock: a minute stays that minute, and an hour alone is the whole hour.
import { timeZoneName } from "./wire-guidance.mjs";

const SECOND = 1000, MINUTE = 60 * SECOND, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
// "~" is around. No date is today, no year is every year, and neither AM nor PM is both. After it, only a time zone.
const FORM = /^(~)?(?:(?:(\d{4})-)?((?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])) )?(~)?(1[0-2]|0?[1-9])(?::([0-5]\d)(?::([0-5]\d))?)?(?: ?([AP])\.?M\.?)?(?: (.+))?$/i;
// A further page of choices adds where it starts, since pages differ in size, and a mark of the list it goes on with.
const PAGE = / from (\d{1,5}) of ([0-9a-f]{12})$/i;
// WIRE's own mark, for a time without a date: the day its first page was asked, which every later page and "Start again" keep to.
const KEPT = / \[(\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01]))\]$/;
const ZONE = /^(?:z|utc|gmt|eastern|central|mountain|pacific|[a-z]{1,4}t|(?:utc|gmt)?[+-]\d{1,2}(?::?\d{2})?|[a-z]+(?: [a-z]+){0,3} time)$/i;
const NAMED_DAY = /\b(?:today|yesterday|tomorrow|(?:mon|tues?|wed(?:nes)?|thu(?:rs?)?|fri|sat(?:ur)?|sun)(?:day)?|jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b/i;
// A 24-hour time: any joined to its date by T, otherwise only an hour that AM and PM don't have. Never with anything attached, which rewriting it could lose.
const CLOCK = /(?:(?<=-\d\d)T([01]\d|2[0-3])|(?<![\w:.+-])(00|1[3-9]|2[0-3])):([0-5]\d)(:[0-5]\d)?(?![\w:.+-])/i, ATTACHED = /:\d\d(?:\.\d+)?(?:z|[+-]\d)/i;
// Local readings are kept as if they were UTC, so nothing here depends on today's offset.
const written = options => { const format = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", ...options }); return value => format.format(value); };
const day = written({ year: "numeric", month: "short", day: "numeric" }), month = written({ month: "short" });
const minuteOf = written({ hour: "numeric", minute: "2-digit" }), secondOf = written({ hour: "numeric", minute: "2-digit", second: "2-digit" });
const dateOf = reading => new Date(reading).toISOString().slice(0, 10);
// Two times of day, with AM or PM once when they share it.
const pair = (from, word, to) => `${/ [AP]M$/.test(from) && from.slice(-3) === to.slice(-3) ? from.slice(0, -3) : from} ${word} ${to}`;

/** The time in `at`: whether an instant is in it, and what to say of the requests found by it. Or, when it can't be looked up, what to ask the person (`ask`) or how Copilot writes it (`tell`). */
export function timeAsked(given, timeZone, now) {
    const [suffix = "", from = 1, list] = PAGE.exec(given) ?? [], marked = given.slice(0, given.length - suffix.length), kept = KEPT.exec(marked)?.[1], said = marked.replace(KEPT, ""), zone = timeZoneName(timeZone);
    const at = said.replace(/(?<![^ ~])(?:12(:00)? )?noon\b/i, (_, exactly = "") => `12${exactly} PM`);
    const clock = new Intl.DateTimeFormat("sv-SE", { timeZone, dateStyle: "short", timeStyle: "medium" }), read = instant => Date.parse(`${clock.format(instant).replace(" ", "T")}Z`), today = dateOf(read(now));
    const [form, near, saidYear, saidDate, about = near, hour, minute, second, half = "AP", named] = FORM.exec(at) ?? [], [clocked, joined, own24 = joined, past, rest = ""] = CLOCK.exec(at) ?? [];
    if (/\bmidnight\b/i.test(at)) return { ask: "Midnight could be the start or the end of the day. Which one was it?" };
    const conversion = clocked ? `${own24}:${past}${rest} is ${own24 % 12 || 12}:${past}${rest} ${own24 < 12 ? "AM" : "PM"}. ` : "", toSecond = /\d:\d\d:\d\d/.test(at);
    if (!ATTACHED.test(at) && (clocked || (!form || named) && NAMED_DAY.test(at))) return { tell: `Don't reply or ask the person yet. ${conversion}Write \`at\` again like "${today} 2:04${toSecond ? ":10" : ""} PM"${toSecond ? ", but with the day and the time given, to the second" : ""}: `
        + `the day as a date (today is ${today}, ${zone}), without a year or a date when none was given, and ~ before the time for around. `
        + "Change nothing else, then call wire_get_interaction once more. If that isn't read either, ask the person for the date and time." };
    if (!form) return { ask: unread(said) };
    const own = kept ?? today, isToday = !saidDate && !kept, [year, date] = saidDate ? [saidYear, saidDate] : [own.slice(0, 4), own.slice(5)];
    // The start of that date in a year, and the instants a local reading stands for: none when the clocks skip it, two when it comes twice.
    const startIn = year => { const start = Date.parse(`${year}-${date}`); return dateOf(start).slice(5) === date ? start : NaN; };
    const base = startIn(year ?? 2000);
    // Without a year, that date in every year from one day to another, and in the years beside them for a time around midnight on New Year's Eve.
    const startsFrom = (first, last) => year ? [base] : Array.from({ length: last.slice(0, 4) - first.slice(0, 4) + 3 }, (_, i) => startIn(first.slice(0, 4) - 1 + i)).filter(Number.isFinite);
    if (Number.isNaN(base)) return { ask: `There's no ${month(Date.parse(`2000-${date.slice(0, 2)}`))} ${Number(date.slice(3))}${year ? ` in ${year}` : ""}. Which day was it?` };
    const instants = reading => [...new Set([-DAY, DAY].map(shift => reading - (read(reading + shift) - reading - shift)))].filter(instant => read(instant) === reading);
    // Each time of day it can mean, the morning and the evening one when neither was said, and how far each reaches. Around a second is around its minute.
    const exact = about ? undefined : second, unit = exact ? SECOND : minute ? MINUTE : HOUR;
    const starts = [...half.toUpperCase()].map(letter => (hour % 12 + (letter === "P" ? 12 : 0)) * HOUR + (minute ?? 0) * MINUTE + (exact ?? 0) * SECOND);
    const hours = starts.map(start => pair(minuteOf(start - start % HOUR), "to", minuteOf(start - start % HOUR + HOUR - MINUTE))).join(" or ");
    const within = end => saidDate ? end : Math.min(DAY, Math.max(0, end)), spans = starts.map(start => about ? [within(start - HOUR / 2), within(start + HOUR / 2 + MINUTE)] : [start, start + unit]);
    const crosses = spans.some(([from, to]) => from < 0 || to > DAY);
    const reach = ([from, to]) => pair(`${minuteOf(from)}${from < 0 ? " the day before" : ""}`, "to", `${minuteOf(to - MINUTE)}${to > DAY ? " the day after" : ""}`);
    const time = about ? `around ${spans.map((span, i) => `${minuteOf(starts[i])} (${reach(span)})`).join(" or ")}` : minute ? starts.map(exact ? secondOf : minuteOf).join(" or ") : hours;
    const when = isToday ? `today, ${day(base)}` : year ? `on ${day(base)}` : `on ${month(base)} ${Number(date.slice(3))} of any year`;
    // The first and last moments searched on the given dates. Between them a zone's name changes once at most, so they have every name it can go by.
    const searchedOn = dates => dates.flatMap(start => spans.flatMap(([from, to]) => [from, to - Math.min(unit, MINUTE)]).flatMap(into => instants(start + into)));
    if (year && !about && !searchedOn([base]).length) return { ask: `There was no ${time} ${when}, ${zone}: the clocks went forward past it. What time was it?` };
    // The names that mean this very zone at an instant, never its distance from UTC, which other zones share.
    const styles = named ? ["short", "long", "shortGeneric", "longGeneric"].map(style => new Intl.DateTimeFormat("en-US", { timeZone, timeZoneName: style })) : [];
    const names = instant => styles.map(format => format.formatToParts(instant).find(part => part.type === "timeZoneName").value)
        .filter(name => !/^(?:GMT|UTC)[+-]/.test(name)).concat(zone, timeZone).flatMap(name => [name, name.replace(/ time$/i, "")]).map(name => name.toLowerCase());
    const isNamed = instant => !named || names(instant).includes(named.toLowerCase());
    // Refused only when it's right nowhere in the search: in the year given, or in any of enough years for that date to fall on every day of the week. A time the clocks skip has the names just before and after it.
    const years = year ? [year] : Array.from({ length: 30 }, (_, i) => today.slice(0, 4) - 28 + i), searched = named ? searchedOn(years.map(startIn).filter(Number.isFinite)) : [];
    if (named && !(searched.length ? searched : searchedOn([base - DAY, base + DAY])).some(isNamed)) return { ask: ZONE.test(named) ? `WIRE looks up times in ${zone} only, not ${named}. What time was it in ${zone}?` : unread(said) };
    // A name that's right for only part of a year limits what was searched, so it's said with the time.
    const part = years.every(year => [0, 6].every(index => isNamed(Date.UTC(year, index)))) ? "" : ` ${named}`, asked = `${time}${part}`, wanted = `${asked}${isToday ? " today" : year && !crosses ? "" : ` ${when}`}`;
    // A time that comes twice that day says which one it is.
    const timeOf = instant => {
        const own = read(instant), away = Math.round((own - instant) / MINUTE), size = Math.abs(away), minutes = size % 60 ? `:${String(size % 60).padStart(2, "0")}` : "";
        return instants(own).length > 1 ? `${secondOf(own)} (UTC${away < 0 ? "-" : "+"}${Math.floor(size / 60)}${minutes})` : secondOf(own);
    };
    const dayOf = instant => day(read(instant));
    // In the order they happened, which isn't the clock's when an hour comes twice. The day is said once, or with each time when they differ.
    const started = (times, on) => {
        const [first, last] = [times[0], times.at(-1)], apart = dayOf(first) !== dayOf(last), at = instant => `${timeOf(instant)}${apart ? ` on ${dayOf(instant)}` : ""}`;
        return `${times.length > 2 ? `started, the first at ${at(first)} and the last at ${at(last)}` : `started at ${times.length > 1 ? pair(at(first), "and", at(last)) : at(first)}`}${apart ? "" : on}`;
    };
    return {
        includes(instant) {
            if (!Number.isFinite(instant)) return false;
            const own = read(instant), day = dateOf(own);
            return startsFrom(day, day).some(start => spans.some(([from, to]) => own - start >= from && own - start < to)) && isNamed(instant);
        },
        // The one match, by its own real time and what that time is.
        found({ prompt, started: times }) {
            const on = ` on ${dayOf(prompt ?? times[0])}`;
            return prompt ? `This request was asked at ${timeOf(prompt)}${on}, ${zone}. It's the only visible one WIRE found for ${wanted}.`
                : `${times.length} of this request's Work IQ calls ${started(times, on)}, ${zone}. It's the only visible request WIRE found for ${wanted}.`;
        },
        // One of several, by the same times. Its day is said when the question could mean more than one, or when it was asked on another.
        choice({ asked: sent, prompt, started: times }) {
            const own = dayOf(prompt ?? times[0]), on = year && !crosses ? "" : ` on ${own}`;
            return prompt ? `Asked at ${timeOf(prompt)}${on}` : [sent && `Asked at ${timeOf(sent)}${dayOf(sent) === own ? "" : ` on ${dayOf(sent)}`}`, `${times.length} call${times.length === 1 ? "" : "s"} ${started(times, on)}`].filter(Boolean).join("; ");
        },
        several: (many, from, to) => `WIRE found ${many} visible requests for ${asked} ${when}, ${zone}.${to - from + 1 === many ? "" : from === to ? ` This is ${to} of ${many}.` : ` These are ${from} to ${to} of ${many}.`} ${from === to ? "Is it the one you mean?" : "Which one do you mean?"}`,
        tooLong: many => `WIRE found ${many} visible requests for ${asked} ${when}, ${zone}, but can't list them: the names of the calls to include are too long. Which calls matter most?`,
        // Whether this time can fall on a day from a chat's first to its last. One that isn't known could be any.
        covers(...ends) {
            const [first, last] = ends.map(instant => Number.isFinite(instant) ? dateOf(read(instant)) : null);
            if (!year && !(first && last)) return true;
            const days = startsFrom(first, last).filter(start => !named || searchedOn([start]).some(isNamed)).flatMap(start => spans.flatMap(([from, to]) => [dateOf(start + from), dateOf(start + to - 1)]));
            return days.some(day => (!first || first <= day) && (!last || day <= last));
        },
        none: gaps => `WIRE found no visible request asked, or Work IQ call started, ${about ? "" : minute ? "at " : "from "}${asked} ${when}, ${zone}, in the times it could use.${gaps}${!saidDate ? " Which day was it?" : minute && !about ? ` Should it check the whole ${exact ? `minute, ${starts.map(minuteOf).join(" or ")}` : `hour, ${hours}`}${part}?` : ""}`,
        stale: `WIRE can't go on with that list for ${asked} ${when}, ${zone}. Should it start again?`,
        from: Number(from), list, first: `${at}${saidDate ? "" : ` [${own}]`}`,
    };
}
const unread = at => `WIRE can't look up "${at}" as a time. What time was it? For example, 9:04 AM, or around 9 AM on March 3.`;
