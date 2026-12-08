// Saves a findings deck of the user's recorded Work IQ activity as one HTML file in Documents\WIRE decks.
// The figures come from WIRE's own evidence (collect.mjs) and the file is the only thing written: WIRE's records don't change.
import { mkdir, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { collectFindings } from "./collect.mjs";
import { loadAssets, rangeLabel, renderDeck } from "./render.mjs";

export const deckDirectory = () => path.join(os.homedir(), "Documents", "WIRE decks");

export async function saveFindingsDeck(evidence, { days, from, to } = {}, { directory = deckDirectory, now = () => new Date(), timeZoneName = zone => zone } = {}) {
    const findings = await collectFindings(evidence, { days, from, to });
    const label = rangeLabel(findings.period.from, findings.period.to);
    if (!findings.totals) {
        return { saved: false, period: { ...findings.period, label },
            reason: `WIRE recorded no Work IQ tool calls from ${label}, so there's nothing for a deck to show. Nothing was saved.` };
    }
    const timeZoneLabel = timeZoneName(findings.period.timeZone);
    const deck = renderDeck(findings, await loadAssets(), { timeZoneLabel });
    const stamp = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: findings.period.timeZone, year: "numeric", month: "2-digit", day: "2-digit",
        hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).formatToParts(now()).map(part => [part.type, part.value]));
    const folder = directory();
    await mkdir(folder, { recursive: true });
    const file = path.join(folder, `wire-findings-${stamp.year}-${stamp.month}-${stamp.day}-${stamp.hour}${stamp.minute}${stamp.second}.html`);
    await writeFile(file, deck.html, { encoding: "utf8", flag: "wx" });
    const headline = deck.titles.slice(1).map(title => `- ${title.replace(/^[^:]+: /, "")}`);
    const answerBlock = [`Saved your WIRE findings deck (${deck.slides} slides, ${label}, ${timeZoneLabel}) to ${file}.`, "",
        "What it says:", ...headline, "",
        "Open the file in a browser; arrow keys move between slides and printing gives one slide per page. It has no prompt text. Nothing was saved in WIRE: its own records weren't changed."].join("\n");
    return {
        saved: true, file, slides: deck.slides, slideTitles: deck.titles,
        period: { ...findings.period, label, timeZoneLabel },
        ...(findings.unreadChats && { unreadChats: findings.unreadChats }),
        ...(findings.visibleOnly && { hidden: "Some activity is hidden in WIRE, so the deck covers visible activity only." }),
        answerBlock, mustContain: [file, "Nothing was saved in WIRE"],
        answer: "Required: post `answerBlock` as written, as your whole reply (add the `unreadChats` line once after it when present). Don't restate the slides or add figures of your own.",
    };
}
