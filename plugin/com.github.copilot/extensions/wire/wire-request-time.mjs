// The date and time a person gives for a request, on their own clock: a minute stays that minute, and an hour alone is the whole hour.
import { timeZoneName } from "./wire-guidance.mjs";

const MINUTE = 60000, HOUR = 60 * MINUTE, FORM = /^(\d{4}-\d{2}-\d{2}) (1[0-2]|0?[1-9])(?::([0-5]\d))? ([AP])M$/i;
// Local readings are kept as if they were UTC, so nothing here depends on today's offset.
const written = options => { const format = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", ...options }); return value => format.format(value); };
const day = written({ year: "numeric", month: "short", day: "numeric" }), minuteOf = written({ hour: "numeric", minute: "2-digit" }), secondOf = written({ hour: "numeric", minute: "2-digit", second: "2-digit" });
// Two times of day, with AM or PM once when they share it.
const pair = (from, word, to) => `${from.slice(-3) === to.slice(-3) ? from.slice(0, -3) : from} ${word} ${to}`;

/** The time in `at`, or null when WIRE can't read it: whether a recorded time is in it, and what to say of the requests found by it. */
export function timeAsked(at, timeZone) {
    const [, date, hour, minute, half] = FORM.exec(at) ?? [];
    if (!date) return null;
    const clock = new Intl.DateTimeFormat("sv-SE", { timeZone, dateStyle: "short", timeStyle: "medium" }), read = value => Date.parse(`${clock.format(new Date(value)).replace(" ", "T")}Z`);
    const top = Date.parse(`${date}T00:00Z`) + (hour % 12 + (/p/i.test(half) ? 12 : 0)) * HOUR, from = top + (minute ?? 0) * MINUTE, to = from + (minute ? MINUTE : HOUR);
    const wholeHour = pair(minuteOf(top), "to", minuteOf(top + HOUR - MINUTE)), asked = minute ? minuteOf(from) : wholeHour, where = `on ${day(from)}, ${timeZoneName(timeZone)}`;
    return {
        includes: value => Number.isFinite(Date.parse(value)) && read(value) >= from && read(value) < to,
        // The one match, by its own real time and what that time is.
        found({ prompt, started }) {
            if (prompt) return `This request was asked at ${secondOf(read(prompt))} ${where}. It's the only visible one WIRE found for ${asked}.`;
            const times = started.map(read).sort((a, b) => a - b).map(secondOf), many = times.length;
            const when = many > 2 ? `started, the first at ${times[0]} and the last at ${times.at(-1)}` : `started at ${many > 1 ? pair(times[0], "and", times[1]) : times[0]}`;
            return `${many} of this request's Work IQ calls ${when} ${where}. It's the only visible request WIRE found for ${asked}.`;
        },
        none: `WIRE found no visible request asked, or Work IQ call started, ${minute ? "at" : "from"} ${asked} ${where}, in the times it could use.${minute ? ` Should it check the whole hour, ${wholeHour}?` : ""}`,
        several: many => `WIRE found ${many} visible requests for ${asked} ${where}.`,
    };
}
