// The date and time a person gives for a request, on their own clock: a minute stays that minute, and an hour alone is the whole hour.
import { timeZoneName } from "./wire-guidance.mjs";

const MINUTE = 60000, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
// A year and AM or PM only when given. A further page of choices adds which one, and a mark of the list it goes on with.
const FORM = /^(?:(\d{4})-)?(\d{2}-\d{2}) (1[0-2]|0?[1-9])(?::([0-5]\d))?(?: ([AP])M)?(?: page (\d{1,4}) of ([0-9a-f]{12}))?$/i;
// Local readings are kept as if they were UTC, so nothing here depends on today's offset.
const written = options => { const format = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", ...options }); return value => format.format(value); };
const day = written({ year: "numeric", month: "short", day: "numeric" }), dayOnly = written({ month: "short", day: "numeric" });
const minuteOf = written({ hour: "numeric", minute: "2-digit" }), secondOf = written({ hour: "numeric", minute: "2-digit", second: "2-digit" });
// Two times of day, with AM or PM once when they share it.
const pair = (from, word, to) => `${from.slice(-3) === to.slice(-3) ? from.slice(0, -3) : from} ${word} ${to}`;

/** The time in `at`, or null when WIRE can't read it: whether a recorded time is in it, and what to say of the requests found by it. */
export function timeAsked(at, timeZone) {
    const [, year, date, hour, minute, half = "AP", page, list] = FORM.exec(at) ?? [];
    if (!date) return null;
    const clock = new Intl.DateTimeFormat("sv-SE", { timeZone, dateStyle: "short", timeStyle: "medium" }), read = value => Date.parse(`${clock.format(new Date(value)).replace(" ", "T")}Z`);
    // Each time of day it can mean: the morning and the evening one when neither was said.
    const starts = [...half.toUpperCase()].map(letter => (hour % 12 + (letter === "P" ? 12 : 0)) * HOUR + (minute ?? 0) * MINUTE), hourOf = start => pair(minuteOf(start - start % HOUR), "to", minuteOf(start - start % HOUR + HOUR - MINUTE));
    const hours = starts.map(hourOf).join(" or "), asked = minute ? starts.map(minuteOf).join(" or ") : hours, zone = timeZoneName(timeZone);
    const when = year ? `on ${day(Date.parse(`${year}-${date}`))}` : `on ${dayOnly(Date.parse(`2000-${date}`))} of any year`, wanted = `${asked}${year ? "" : ` ${when}`}`;
    const started = values => { const times = values.map(read).sort((a, b) => a - b).map(secondOf);
        return times.length > 2 ? `started, the first at ${times[0]} and the last at ${times.at(-1)}` : `started at ${times.length > 1 ? pair(times[0], "and", times[1]) : times[0]}`; };
    return {
        includes: value => { if (!Number.isFinite(Date.parse(value))) return false;
            const own = read(value), into = own % DAY; return new Date(own).toISOString().slice(year ? 0 : 5, 10) === (year ? `${year}-${date}` : date) && starts.some(start => into >= start && into < start + (minute ? MINUTE : HOUR)); },
        // The one match, by its own real time and what that time is.
        found({ prompt, started: times }) {
            const on = `on ${day(read(prompt ?? times[0]))}, ${zone}`;
            return prompt ? `This request was asked at ${secondOf(read(prompt))} ${on}. It's the only visible one WIRE found for ${wanted}.`
                : `${times.length} of this request's Work IQ calls ${started(times)} ${on}. It's the only visible request WIRE found for ${wanted}.`;
        },
        // One of several, by the same times. Its day is said when the question could mean more than one.
        choice: ({ asked: sent, prompt, started: times }) => [sent && `Asked at ${secondOf(read(sent))}`, !prompt && `${times.length} call${times.length === 1 ? "" : "s"} ${started(times)}`].filter(Boolean).join("; ") + (year ? "" : ` on ${day(read(prompt ?? times[0]))}`),
        several: (many, from, to) => `WIRE found ${many} visible requests for ${asked} ${when}, ${zone}.${to - from + 1 === many ? "" : from === to ? ` This is ${to} of ${many}.` : ` These are ${from} to ${to} of ${many}.`} ${from === to ? "Is it the one you mean?" : "Which one do you mean?"}`,
        none: `WIRE found no visible request asked, or Work IQ call started, ${minute ? "at" : "from"} ${asked} ${when}, ${zone}, in the times it could use.${minute ? ` Should it check the whole hour, ${hours}?` : ""}`,
        stale: `WIRE can't go on with that list for ${asked} ${when}, ${zone}. Should it start again?`,
        page: Number(page ?? 1), list, first: at.replace(/ page .*$/i, ""),
    };
}
