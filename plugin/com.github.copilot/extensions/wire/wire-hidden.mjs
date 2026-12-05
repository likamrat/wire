// The interactions the user hid in WIRE, as WIRE's opaque card references. WIRE keeps hiding in the
// browser, so the WIRE panel reports its hidden cards; the plugin keeps the latest report in its own
// data folder so later conversations (and the CLI) withhold the same cards. Never any card text.
import { readFileSync, writeFileSync, mkdirSync, renameSync } from "node:fs";
import path from "node:path";

const REF = /^card-[a-f0-9]{32}$/;
const LIMIT = 2000;

export function createHiddenCards({ directory = process.env.COPILOT_PLUGIN_DATA, now = () => new Date() } = {}) {
    const file = directory ? path.join(directory, "hidden-cards.json") : null;
    let memory = null;
    function load() {
        if (!file) return null;
        try {
            const saved = JSON.parse(readFileSync(file, "utf8"));
            if (saved?.version === 1 && Array.isArray(saved.refs)) return { refs: saved.refs.filter(ref => REF.test(ref)).slice(0, LIMIT), unknown: saved.unknown === true, at: String(saved.at ?? "") };
        } catch {}
        return null;
    }
    return {
        // A report from the WIRE panel replaces the previous one: restoring a card in WIRE shows it to the agent again.
        report({ hidden, hiddenUnknown = false }) {
            if (!Array.isArray(hidden)) return;
            memory = { refs: [...new Set(hidden.filter(ref => typeof ref === "string" && REF.test(ref)))].slice(0, LIMIT), unknown: hiddenUnknown === true, at: now().toISOString() };
            if (!file) return;
            try {
                mkdirSync(directory, { recursive: true });
                writeFileSync(`${file}.tmp`, JSON.stringify({ version: 1, ...memory }));
                renameSync(`${file}.tmp`, file);
            } catch {}
        },
        // { refs: Set, unknown } from the newest report, this conversation's or another's.
        // unknown means WIRE couldn't read its hidden cards, so, like WIRE, every card counts as hidden.
        current() {
            const state = [memory, load()].filter(Boolean).sort((a, b) => b.at.localeCompare(a.at))[0];
            return { refs: new Set(state?.refs ?? []), unknown: state?.unknown === true, reported: Boolean(state) };
        },
    };
}
