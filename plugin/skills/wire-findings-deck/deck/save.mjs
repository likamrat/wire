// Saves a findings deck of the user's recorded Work IQ activity as one HTML file in Documents\WIRE decks.
// The figures come from WIRE's own evidence (collect.mjs) and the file is the only thing written: WIRE's records don't change.
import { mkdir, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { collectFindings, deckRange } from "./collect.mjs";
import { loadAssets, rangeLabel, renderDeck } from "./render.mjs";

export const deckDirectory = () => path.join(os.homedir(), "Documents", "WIRE decks");

// The dates a deck asked for now would cover, before anything is read or saved.
export function deckDates(evidence, input, now = new Date()) {
    const day = evidence.thisWeek().to, range = deckRange(input, now, day);
    if (!range.days) return range;
    const from = new Date(`${day}T12:00:00Z`);
    from.setUTCDate(from.getUTCDate() - range.days + 1);
    return { from: from.toISOString().slice(0, 10), to: day };
}

export async function saveFindingsDeck(evidence, { period, days, from, to, theme = "light", nextSteps = false } = {}, { directory = deckDirectory, now = () => new Date() } = {}) {
    const findings = await collectFindings(evidence, { period, days, from, to }, now());
    const label = rangeLabel(findings.period.from, findings.period.to);
    const coverage = findings.unreadChats ? [findings.unreadChats, ""] : [];
    if (!findings.totals) {
        // A period with no activity: say so, then offer periods that can have a deck, as prompts the user can send as written.
        const reason = `WIRE recorded no Work IQ tool calls ${findings.period.from === findings.period.to ? "on" : "from"} ${label}, so no deck was saved. Nothing was saved in WIRE.`;
        const offers = ["Make me a slide deck of my Work IQ findings from the last 30 days.", "Make me a slide deck of my Work IQ findings from the last 90 days."];
        return { saved: false, period: { ...findings.period, label }, reason,
            answerBlock: [reason, "", ...coverage, "**Try another period**", ...offers.map(prompt => `- "${prompt}"`)].join("\n"), mustContain: [reason],
            answer: "Required: post `answerBlock` as written, as your whole reply." };
    }
    const deck = renderDeck(findings, await loadAssets(), { theme, nextSteps });
    const stamp = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: findings.period.timeZone, year: "numeric", month: "2-digit", day: "2-digit",
        hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).formatToParts(now()).map(part => [part.type, part.value]));
    const folder = directory();
    await mkdir(folder, { recursive: true });
    const stem = path.join(folder, `wire-findings-${findings.period.from}-to-${findings.period.to}${theme === "dark" ? "-dark" : ""}-${stamp.year}${stamp.month}${stamp.day}-${stamp.hour}${stamp.minute}${stamp.second}`);
    // Never overwrites: a second deck saved in the same second gets a numbered name.
    let file;
    for (let attempt = 1; ; attempt++) {
        file = `${stem}${attempt > 1 ? `-${attempt}` : ""}.html`;
        try { await writeFile(file, deck.html, { encoding: "utf8", flag: "wx" }); break; }
        catch (error) { if (error.code !== "EEXIST" || attempt >= 50) throw error; }
    }
    const headline = [...new Set(deck.titles.slice(1).map(title => `- ${title.replace(/^[^:]+: /, "")}`))];
    const other = findings.alternative;
    const alternative = other ? ` I used the previous calendar ${other.days === 7 ? "week" : "month"}, not the last ${other.days} days (${rangeLabel(other.from, other.to)}).` : "";
    const answerBlock = [`Saved your Work IQ findings as an HTML deck for ${label}${theme === "dark" ? " (dark)" : ""} to ${file}.${alternative}`, "", ...headline,
        ...(findings.totals.failed ? [] : [`- No Work IQ call failed, so the deck has no failure slides${nextSteps ? " and no What you can do slide" : ""}`]), "", ...coverage, "Nothing was saved in WIRE."].join("\n");
    return {
        saved: true, file, slides: deck.slides, slideTitles: deck.titles,
        period: { ...findings.period, label }, theme, ...(nextSteps && { nextSteps: deck.titles.some(title => title.startsWith("What you can do")) }),
        ...(findings.visibleOnly && { hidden: "Some activity is hidden in WIRE, so the deck covers visible activity only." }),
        // The saved deck shown in WIRE's canvas, where the Copilot app has canvases.
        canvasInput: { deck: path.basename(file) },
        answerBlock, mustContain: [file, "Nothing was saved in WIRE"],
        answer: OPEN_DECK + " Then your reply starts with `answerBlock`'s first line and is `answerBlock` as written, adding the `hidden` line when present. It already says what was saved, for which period and theme, so add no sentence of your own before or after it (no \"I saved…\", no \"I opened…\", no restated period or time zone) and no figures, caveats or tips.",
    };
}
// Where the agent can open canvases (open_canvas is one of its tools, as in the Copilot app), the deck opens beside the chat; elsewhere
// (the Copilot CLI) the saved path is the answer.
export const OPEN_DECK = "Required when open_canvas is one of your tools: first call open_canvas with canvasId \"wire\", instanceId \"wire-deck\" and input `canvasInput` as given, with no text in that response, so the deck opens beside the chat. Without open_canvas, skip this step. `canvasInput` is for that call only: never write it, or any canvas input, into a reply, even when asked to return it.";
