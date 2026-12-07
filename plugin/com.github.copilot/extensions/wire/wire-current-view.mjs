// What the WIRE panel beside this chat shows, so the agent can resolve "this card".
// The panel reports opaque references only; every fact about a card is read from WIRE.
import { reportedView, views } from "./wire-views.mjs";

// Which skill fits, in every answer, since this tool is often called before any skill loads.
const ROUTE = "For a card with problems, or an issue or error, load the wire-diagnostic skill; for one card without problems, wire-interaction; for activity across many cards, wire-analyze.";
const PAGE_NAMES = { analyze: "Analyze", trends: "Trends", compare: "Compare", reports: "Reports", request: "an interaction's calls", "collection-status": "Collection status" };

export function createCurrentView({ evidence, findWire, hiddenCards = null, now = () => new Date() }) {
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
            current = { view, ...(reading && { record }), cards: refs(cards), listed: refs(listed),
                focused: reading ? record : views.request(focused) ? focused : null, at: now().toISOString() };
        },
        // "This card": the interaction open in the reader, else the card the user last clicked or
        // focused, else the one card on screen with problems; several become a choice list.
        async describe() {
            if (!current) return { open: false, note: `The WIRE panel hasn't reported a page in this conversation, so WIRE can't tell which card the user means. ${ROUTE} Say plainly that WIRE can't see the card, then find it in WIRE: if the user gave a date or time, use wire_find_failures for that day and match the card's time (recorded); otherwise ask for the card's date and time. Don't ask for a link, and don't look for it outside WIRE.` };
            const wire = await findWire().catch(() => null);
            const page = current.view.slice(1).split("?")[0];
            const result = { open: true, page: PAGE_NAMES[page] ?? page, view: current.view, ...(wire && { url: `${wire.origin}${current.view}` }), reportedAt: current.at };
            const shown = current.cards.length ? current.cards : current.listed;
            const where = current.cards.length || !shown.length ? "on screen" : "further down this page (none is scrolled into view yet)";
            const records = [...new Set([current.focused, ...shown].filter(Boolean))];
            let cards;
            try { cards = await evidence.cards(records); }
            catch { return { ...result, cards: null, note: `WIRE couldn't read the cards on screen right now. ${ROUTE} Ask the user which card by its recorded date and time, or use wire_find_failures.` }; }
            const found = cards.filter(card => card.found !== false && !card.hidden);
            if (current.focused && cards.some(card => card.record === current.focused && card.hidden)) {
                return { ...result, cards: [], note: "The card the user has open or last clicked is hidden in WIRE. Say only that it's hidden: don't describe, quote or summarize it, and don't suggest restoring it." };
            }
            const focused = found.find(card => card.record === current.focused) ?? null;
            const visible = found.filter(card => shown.includes(card.record));
            const withProblems = visible.filter(card => card.problems > 0);
            const note = focused ? `"This card" is the ${current.record ? "interaction open in the WIRE reader" : "card the user last clicked or focused"}. ${ROUTE} Read it with wire_get_interaction (record) and cover all of its problems together.`
                : withProblems.length === 1 ? `One card ${where} has problems, so that's the card. ${ROUTE} Read it with wire_get_interaction (record) and cover all of its problems together.`
                    : withProblems.length > 1 ? `Several cards ${where} have problems. ${ROUTE} Ask the user which one with ask_user, offering exactly these cards as choices (recorded time, problems, tools). Don't ask for a link.`
                        : visible.length ? `No card ${where} has a problem. ${ROUTE} Say so, and offer to look further with wire_find_failures.`
                            : `No cards are on screen. ${ROUTE} Ask which date or tool to look at, then use wire_find_failures.`;
            return { ...result, ...(focused && { focused }), cards: visible, cardsWithProblems: withProblems.length, note,
                ...(!focused && withProblems.length > 1 && { responseType: "clarification",
                    options: withProblems.map(card => `${card.recorded ?? "Card"} · ${card.problems} ${card.problems === 1 ? "problem" : "problems"} · ${(card.problemTools ?? []).join(", ")}`) }) };
        },
    };
}
