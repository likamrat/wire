// What the WIRE panel beside this chat shows, so the agent can resolve "this card".
// The panel reports opaque references only; every fact about a card is read from WIRE.
import { mkdirSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { reportedView, views } from "./wire-views.mjs";

const CHAT = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const KEEP_MS = 7 * 24 * 60 * 60 * 1000;

// A receipt of the page the panel in one chat shows, in the plugin's data folder (current-view\<chat ID>.json), so someone
// can confirm which card is open in that chat before asking anything there. Opaque references only, never card text.
// Receipts of chats not reported for a week are removed.
export function createViewReceipts({ directory = process.env.COPILOT_PLUGIN_DATA, chat = () => null, now = () => new Date() } = {}) {
    return current => {
        const id = chat();
        if (!directory || !CHAT.test(id ?? "")) return;
        const folder = path.join(directory, "current-view"), file = path.join(folder, `${id}.json`);
        try {
            mkdirSync(folder, { recursive: true });
            const { view, record = null, focused, cards, listed, since, at } = current;
            writeFileSync(`${file}.tmp`, JSON.stringify({ version: 1, chat: id, view, record, focused, cards, listed, since, at }));
            renameSync(`${file}.tmp`, file);
            for (const name of readdirSync(folder)) {
                const other = path.join(folder, name);
                if (other !== file && now() - statSync(other).mtimeMs > KEEP_MS) rmSync(other, { force: true });
            }
        } catch {}
    };
}

// Which skill fits, in every answer, since this tool is often called before any skill loads.
const ROUTE = "Load wire-interaction for clean cards or request facts (a failure as a locator); wire-diagnostic for failure details, diagnosis or problem reviews; wire-analyze across cards.";
const PAGE_NAMES = { analyze: "Analyze", trends: "Trends", compare: "Compare", reports: "Reports", request: "an interaction's calls", "collection-status": "Collection status" };

export function createCurrentView({ evidence, findWire, hiddenCards = null, now = () => new Date(), receipt = () => {} }) {
    let current = null;
    return {
        // A page report from the panel: its address, the reader's record, the cards on screen, the page's first cards
        // (for a page opened above its cards), the one last touched,
        // and the cards hidden in that WIRE (kept for every conversation, so the agent withholds them everywhere).
        update(path, record, { cards = [], listed = [], focused = null, hidden, hiddenUnknown = false } = {}) {
            if (Array.isArray(hidden)) hiddenCards?.report({ hidden, hiddenUnknown });
            const reading = views.request(record);
            const view = reading ?? reportedView(path);
            if (!view) return;
            const refs = values => [...new Set((Array.isArray(values) ? values : []).filter(value => views.request(value)))].slice(0, 20);
            const at = now().toISOString(), pointed = reading ? record : views.request(focused) ? focused : null;
            // Since when this page and card have shown, unchanged by scrolling or a card's visibility.
            const since = current?.view === view && current.record === (reading ? record : undefined) && current.focused === pointed ? current.since : at;
            current = { view, ...(reading && { record }), cards: refs(cards), listed: refs(listed), focused: pointed, since, at };
            receipt(current);
        },
        // "This card": the interaction open in the reader, else the card the user last clicked or
        // focused, else the one card on screen with problems; several become a choice list.
        async describe() {
            if (!current) return { open: false, note: `The WIRE panel hasn't reported a page in this conversation, so WIRE can't tell which card the user means. ${ROUTE} Say plainly that WIRE can't see the card, then find it in WIRE: use wire_get_interaction with \`at\` for the time the user gave, or ask for the card's date and time. Don't ask for a link, and don't look for it outside WIRE.` };
            const wire = await findWire().catch(() => null);
            const page = current.view.slice(1).split("?")[0];
            const result = { open: true, page: PAGE_NAMES[page] ?? page, view: current.view, ...(wire && { url: `${wire.origin}${current.view}` }), shownSince: current.since, reportedAt: current.at };
            const shown = current.cards.length ? current.cards : current.listed;
            const where = current.cards.length || !shown.length ? "on screen" : "on this page but not in view right now";
            const records = [...new Set([current.focused, ...shown].filter(Boolean))];
            let cards;
            try { cards = await evidence.cards(records); }
            catch { return { ...result, cards: null, note: `WIRE couldn't read the cards on screen right now. ${ROUTE} Ask the user for the card's recorded date and time, then use wire_get_interaction with \`at\`.` }; }
            const found = cards.filter(card => card.found !== false && !card.hidden);
            if (current.focused && cards.some(card => card.record === current.focused && card.hidden)) {
                return { ...result, cards: [], note: "The card the user has open or last clicked is hidden in WIRE. Say only that it's hidden: don't describe, quote or summarize it, and don't suggest restoring it." };
            }
            const focused = found.find(card => card.record === current.focused) ?? null;
            const visible = found.filter(card => shown.includes(card.record));
            const withProblems = visible.filter(card => card.problems > 0);
            const note = focused ? `"This card" is the ${current.record ? "interaction open in the WIRE reader" : "card the user last clicked or focused"}. ${ROUTE} Use wire_get_interaction (record). In general reviews cover all problems together.`
                : withProblems.length === 1 ? `One card ${where} has problems, so that's the card. ${ROUTE} Use wire_get_interaction (record). In general reviews cover all problems together.`
                    : withProblems.length > 1 ? `Several cards ${where} have problems. ${ROUTE} Ask the user which one with ask_user, offering exactly these cards as choices (recorded time, problems, tools). Don't ask for a link.`
                        : visible.length ? `No card ${where} has a problem. ${ROUTE} Say so, and offer to find a request by its time (wire_get_interaction with \`at\`) or failures (wire_find_failures).`
                            : `No cards are on screen. ${ROUTE} Ask what to look for: a request by its time (wire_get_interaction with \`at\`), or failures by date or tool (wire_find_failures).`;
            return { ...result, ...(focused && { focused }), cards: visible, cardsWithProblems: withProblems.length, note,
                ...(!focused && withProblems.length > 1 && { responseType: "clarification",
                    options: withProblems.map(card => `${card.recorded ?? "Card"} · ${card.problems} ${card.problems === 1 ? "problem" : "problems"} · ${(card.problemTools ?? []).join(", ")}`) }) };
        },
    };
}
