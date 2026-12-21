// Whether the user's WIRE agent & skills (this plugin) are behind the published release, or out of step with their WIRE, said once
// per session in one line; and the update the user asks for, run through Copilot's own plugin command. Never blocks an answer:
// the check runs in the background, at most once a day, and a failed or offline check says nothing.
import { execFile } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { pluginSource } from "./wire-plugin-source.mjs";
import routesFile from "../../hooks/routes.json" with { type: "json" };

// The catalog Copilot's plugin Update reads (wire@wire): the version it would install now.
export const CATALOG_URL = "https://raw.githubusercontent.com/likamrat/wire/main/.github/plugin/marketplace.json";
// The /health pluginApi this plugin was built against. WIRE without one predates it (still works); a higher one is a newer WIRE.
export const KNOWN_PLUGIN_API = 1;
export const UPDATE_COMMAND = "copilot plugin update wire@wire";
const DAY = 24 * 60 * 60 * 1000;

export function installedVersion(root = new URL("../../../", import.meta.url)) {
    try { return JSON.parse(readFileSync(new URL("plugin.json", root), "utf8")).version ?? null; } catch { return null; }
}

// Semantic versions, a pre-release (0.2.16-test.3) before its release; null when either isn't a version.
export function compareVersions(a, b) {
    const parse = value => /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/.exec(String(value ?? "").trim());
    const x = parse(a), y = parse(b);
    if (!x || !y) return null;
    for (let i = 1; i <= 3; i++) if (Number(x[i]) !== Number(y[i])) return Number(x[i]) < Number(y[i]) ? -1 : 1;
    if (!x[4] || !y[4]) return x[4] ? -1 : y[4] ? 1 : 0;
    const p = x[4].split("."), q = y[4].split(".");
    for (let i = 0; i < Math.max(p.length, q.length); i++) {
        if (p[i] === undefined || q[i] === undefined) return p[i] === undefined ? -1 : 1;
        const m = /^\d+$/.test(p[i]) && /^\d+$/.test(q[i]) ? Number(p[i]) - Number(q[i]) : p[i].localeCompare(q[i]);
        if (m) return m < 0 ? -1 : 1;
    }
    return 0;
}

export function agentVersionLine(installed, published) {
    if (!installed) return null;
    const order = compareVersions(installed, published);
    const copy = /-test\b/i.test(installed) ? "test copy " : "";
    return `The WIRE agent & skills in Copilot are ${copy}v${installed}; ` + (order === null ? "WIRE couldn't read the published version to compare."
        : order > 0 ? `the published version is v${published}.` : order === 0 ? "that matches the published version."
        : `v${published} is published, so a newer version is available.`);
}

// The published version, from a cache at most a day old, else the catalog; null when it can't be read.
export async function publishedVersion({ fetchImpl = fetch, cacheFile = null, now = () => Date.now(), timeoutMs = 3000 } = {}) {
    let cached = null;
    if (cacheFile) try { cached = JSON.parse(await readFile(cacheFile, "utf8")); } catch {}
    if (cached && Number.isFinite(cached.checkedAt) && now() - cached.checkedAt < DAY && now() >= cached.checkedAt) return cached.latest ?? null;
    let latest = null;
    try {
        const response = await fetchImpl(CATALOG_URL, { signal: AbortSignal.timeout(timeoutMs) });
        const catalog = response.ok ? await response.json() : null;
        const version = catalog?.plugins?.find(item => item?.name === "wire")?.version;
        latest = compareVersions(version, version) === 0 ? version : null;
    } catch {}
    // A failed check is remembered too, so an offline computer isn't asked again until tomorrow.
    if (cacheFile) try { await mkdir(path.dirname(cacheFile), { recursive: true }); await writeFile(cacheFile, JSON.stringify({ checkedAt: now(), latest })); } catch {}
    return latest;
}

// After a confirmed update, the agent & skills a chat already started with stay as they were: a new session loads the new ones.
const NEW_SESSION = "start a new session with the WIRE agent";
const COMMAND_BLOCK = `\`\`\`\n${UPDATE_COMMAND}\n\`\`\``;
const SELF_UPDATE = `or update them yourself by running this in a terminal:\n\n${COMMAND_BLOCK}`;
// The steps to update by hand; a new session helps only once that update worked.
const MANUAL = `To update them yourself, run this in a terminal:\n\n${COMMAND_BLOCK}\n\nIf that works, ${NEW_SESSION} to use the new version.`;
const FROM_FOLDER = "installed from a folder, so Copilot can't update them. Ask me how to switch to the WIRE marketplace.";

// The steps to update this installation by hand. A test copy's marketplace is pinned to its test channel
// (lib/plugin-install.mjs), so Copilot's update installs that channel, never the published release.
export function manualUpdate(installed, published = null) {
    if (!/-test\b/i.test(String(installed ?? ""))) return MANUAL;
    return `This test copy comes from a WIRE test channel, so Copilot's update installs that channel's newest test copy, not the published version${published ? ` (v${published})` : ""}. WIRE can't tell whether a newer test copy is there. To update it on that channel, run this in a terminal:\n\n${COMMAND_BLOCK}\n\n`
        + `To go back to the published version instead, run \`node scripts/install-plugin.mjs\` in your WIRE checkout. After either one, ${NEW_SESSION} to use the new version.`;
}

// The note for the user, or null: a newer WIRE agent & skills first, then WIRE and its agent & skills out of step.
// `offer`: the note offers to update them, so the user's short yes typed as their next message is their consent.
export function versionNotice({ installed, latest, health, localCopy = null }) {
    // A test copy (0.2.16-test.N) is never told to move to the release.
    if (installed && !/-test\b/i.test(installed) && compareVersions(installed, latest) === -1)
        return localCopy ? { line: `A newer WIRE agent & skills (v${latest}) is available, but yours were ${FROM_FOLDER}`, offer: false }
            : { line: `A newer WIRE agent & skills (v${latest}) is available. Say "update it" and I'll update them, ${SELF_UPDATE}`, offer: true };
    // A WIRE that doesn't report pluginApi predates it and still works: nothing to say.
    if (!health || health.service !== "workiq-evidence" || typeof health.pluginApi !== "number") return null;
    const api = health.pluginApi;
    if (api > KNOWN_PLUGIN_API) return localCopy ? { line: `Your WIRE is newer than its WIRE agent & skills, which were ${FROM_FOLDER}`, offer: false }
        : { line: `Your WIRE is newer than its WIRE agent & skills. Say "update it" and I'll update them, ${SELF_UPDATE}`, offer: true };
    if (api < KNOWN_PLUGIN_API) return { line: "Your WIRE is older than its WIRE agent & skills: in WIRE, choose Update and restart (in its update notice or Settings > General).", offer: false };
    return null;
}
export const noticeLine = input => versionNotice(input)?.line ?? null;

// Once per session: the check starts at once and in the background; a tool result carries the note only when it's ready.
// `shown(where)`: the note reached an answer in this chat's user turn `where.turn`, so it stands as an update offer.
export function createVersionNotice({ installed = installedVersion(), latest, health, localCopy = pluginSource(), consent = consentForPlugin }) {
    let notice = null, shown = false;
    const ready = Promise.all([Promise.resolve().then(latest).catch(() => null), Promise.resolve().then(health).catch(() => null)])
        .then(([published, body]) => { notice = versionNotice({ installed, latest: published, health: body, localCopy }); }).catch(() => {});
    const line = () => shown ? null : notice?.line ?? null;
    return {
        ready,
        pending: line,
        // The note once the check is done, or what there is after `ms`: an offline check never holds an answer up for longer.
        async settled(ms) { await Promise.race([ready, new Promise(resolve => setTimeout(resolve, ms).unref?.())]); return line(); },
        shown({ chat = "this chat", turn = null, answers = 0 } = {}) {
            if (!notice || shown) return;
            shown = true;
            if (notice.offer) consent.offer(chat, { turn, answers });
        },
    };
}
// The Copilot CLI to run the update with: the one the Copilot app ships (newest), else copilot on the PATH.
export function copilotCli({ env = process.env, platform = process.platform } = {}) {
    if (env.WIRE_COPILOT_CLI) return env.WIRE_COPILOT_CLI;
    const base = platform === "win32" && env.LOCALAPPDATA ? path.join(env.LOCALAPPDATA, "copilot-sdk", "cli") : null;
    try {
        const newest = base && readdirSync(base).filter(name => /^\d+\.\d+\.\d+/.test(name))
            .sort((a, b) => compareVersions(b.split("-")[0], a.split("-")[0]) || b.localeCompare(a))
            .map(name => path.join(base, name, "copilot.exe")).find(file => existsSync(file));
        if (newest) return newest;
    } catch {}
    return "copilot";
}

const runCli = (cli, args) => new Promise((resolve, reject) => execFile(cli, args, { windowsHide: true, timeout: 120000 },
    (error, stdout, stderr) => error ? reject(Object.assign(error, { said: `${stderr ?? ""}\n${stdout ?? ""}`.trim() })) : resolve(`${stdout ?? ""}${stderr ?? ""}`)));

// An update offer this plugin made: its own question, or the update note an answer ended with. Each is kept with the user turn it
// was made in (the completion guard counts turns) and how many ask_user answers that turn already had, so only a reply to it can
// count as the user's yes. Copilot's own approval isn't the consent: autopilot with every permission allowed never shows it.
const OFFER_MS = 30 * 60 * 1000;
export function createUpdateConsent({ now = () => Date.now() } = {}) {
    const offers = new Map();
    return {
        offer(chat, { turn = null, answers = 0, question = false } = {}) { offers.set(String(chat), { turn, answers, question, at: now() }); },
        get(chat) { const offer = offers.get(String(chat)); return offer && now() - offer.at <= OFFER_MS && now() >= offer.at ? offer : null; },
        clear(chat) { offers.delete(String(chat)); },
    };
}
const consentForPlugin = createUpdateConsent();

// The user's own words, read at the moment of the update, never the agent's claim. Their whole message is a short yes to the
// offer ("yes", "update it", "yes, go ahead"); a yes with anything else attached ("go ahead and show me the steps") isn't one.
export const ACCEPTED = /^\s*(?:(?:yes|yeah|yep|sure|please)\b[\s,.!]*)*(?:(?:please\s+)?(?:go ahead and\s+)?(?:update|upgrade)(?:\s+(?:it|them|now|for me|the wire agent(?:\s*(?:&|and)\s*skills)?))*|do it|go ahead)?[\s,.!]*(?:please|thanks|thank you)?[\s.!]*$/i;
// Their choice of "Yes, update" in the question the plugin asked, as ask_user reports it.
const CHOSE_YES = /^User responded:\s*Yes, update\s*$/i;
// A message that asks for the update and says not to ask first ("Update the WIRE agent, you don't need to ask me"); never one
// that asks how, for the steps or for an explanation.
const NO_ASK = /\b(?:don'?t|do not|no need to|without|needn'?t)\s+(?:(?:need|have)\s+to\s+)?(?:ask|asking|confirm|confirming|check(?:ing)? with)\b/i;
const STEPS = /\b(?:how|steps?|instructions?|manual(?:ly)?|myself|show me|tell me|explain)\b/i;
export const preapproved = words => NO_ASK.test(words) && /\b(?:update|upgrade|install)\b/i.test(words) && !STEPS.test(words) && !REFUSED.test(words);
// The user's own message says no ("No, thanks", "not now", "don't update it"): nothing is updated or asked, and the offer is gone.
export const REFUSED = /^\s*(?:no|nope|nah)\s*(?:[.,!]|$)|^\s*(?:not now|not yet|later|never ?mind|cancel)\b|\b(?:don'?t|do not|never)\s+(?:update|upgrade|install)\b/i;

// Updates wire@wire through Copilot's own commands (the catalog first, then the plugin), the way scripts/install-plugin.mjs
// does for an existing install, and says the result. It checks the published catalog first: nothing to update is said at once.
// It runs only on the user's yes to an offer it made: "Yes, update" chosen after its question in the same turn, or a short yes typed
// as the very next message after its question or update note (no other turn between), or a request that already says not to ask.
// `turn`: the user's turn now; `answers(turn)`: that turn's ask_user results.
export async function updatePlugin({ run = args => runCli(copilotCli(), args), installed = installedVersion(), localCopy = null, latest = () => publishedVersion(),
    said = "", turn = null, answers = () => [], chat = "this chat", consent = consentForPlugin } = {}) {
    // One command per line; the last one ends in "wire@" on purpose, which reads as cut off unless it's said.
    if (localCopy) return { updated: false, answer: `${localCopy.notice}\n\n\`\`\`\n${localCopy.fix.split(/;\s*/).join("\n")}\n\`\`\`\n\nThe last command ends in "wire@" on purpose: it removes only the local copy and keeps wire@wire.` };
    const words = String(said ?? "");
    const declined = `Nothing changed: the WIRE agent & skills stay at ${installed ? `v${installed}` : "the version you have"}.`;
    // Words another session sent (they keep the host's relay envelope) are never the user's yes or a request not to ask.
    const own = !new RegExp(routesFile.relayed).test(words);
    if (REFUSED.test(words)) {
        consent.clear(chat);
        return { updated: false, answer: declined };
    }
    const published = await Promise.resolve().then(latest).catch(() => null);
    const offer = Number.isInteger(turn) ? consent.get(chat) : null;
    const repliedIn = at => [].concat(answers(at) ?? []).slice(offer?.answers ?? 0);
    const chose = Boolean(offer?.question && offer.turn === turn && repliedIn(turn).some(text => CHOSE_YES.test(String(text ?? "").trim())));
    // Typed as the next message, with no answer to the offer in between (a "No" chosen in ask_user is a decline).
    const typed = Boolean(own && offer && offer.turn === turn - 1 && words.trim() && ACCEPTED.test(words) && !repliedIn(offer.turn).length);
    const agreed = own && preapproved(words) || chose || typed;
    // Asked how to do it themselves: the steps for this installation first, with no update and no question.
    if (!agreed && STEPS.test(words)) return { updated: false, installed, published, answer: `Nothing changed. ${manualUpdate(installed, published)}` };
    if (installed && published && compareVersions(installed, published) >= 0) {
        consent.clear(chat);
        return { updated: false, to: installed, published, answer: installed === published
            ? `The WIRE agent & skills are already the newest version (v${installed}).`
            : /-test\b/i.test(installed) ? `${agentVersionLine(installed, published)}\n\n${manualUpdate(installed, published)}` : agentVersionLine(installed, published) };
    }
    if (!agreed) {
        consent.offer(chat, { turn, answers: [].concat(answers(turn) ?? []).length, question: true });
        // One plain question: what changes, then yes or no.
        const from = installed ? ` from v${installed}` : "";
        const question = published ? `This updates the WIRE agent & skills in Copilot${from} to v${published}. WIRE itself doesn't change. Update now?`
            : `This runs Copilot's update for the WIRE agent & skills${installed ? ` (now v${installed})` : ""}; WIRE couldn't check which version is published. WIRE itself doesn't change. Update now?`;
        return { updated: false, installed, published, question, choices: ["Yes, update", "No"],
            closingSentence: `Waiting for your yes to update the WIRE agent & skills${installed ? ` from v${installed}` : ""}${published ? ` to v${published}` : ""}.`,
            declined,
            next: "Nothing has been updated. Required, in autopilot too: ask `question` once with ask_user, offering `choices`. If no answer comes (ask_user isn't available or the user is away), your whole reply is `question` as written, "
                + "with nothing before or after it (no line about why you ask, that nothing changed or that they weren't there), and task_complete's summary is `closingSentence`, never the question again. "
                + "Only after they choose \"Yes, update\", call wire_update again; your reply is then that call's `answer`. If they choose \"No\", your whole reply is `declined`." };
    }    await consent.clear(chat);
    const versionIn = listing => /wire@wire \(v([^)\s]+)\)/.exec(String(listing ?? ""))?.[1] ?? null;
    try {
        await run(["plugin", "marketplace", "update", "wire"]);
        await run(["plugin", "update", "wire@wire"]);
        const now = versionIn(await run(["plugin", "list"])) ?? installed;
        if (now && installed && compareVersions(now, installed) === 1)
            return { updated: true, from: installed, to: now, answer: `Updated the WIRE agent & skills from v${installed} to v${now}. To use them, ${NEW_SESSION}.` };
        // "Newest" only when the published catalog says so: Copilot's update can finish without installing the version it offers.
        const manual = `\n\n${MANUAL}`;
        if (now && published && compareVersions(now, published) === -1)
            return { updated: false, to: now, published, answer: `Copilot's update finished, but the WIRE agent & skills are still v${now} and v${published} is published.${manual}` };
        if (!published) return { updated: false, to: now, answer: `Copilot's update finished${now ? ` and the WIRE agent & skills are v${now}` : ""}. WIRE couldn't read the published version to check for a newer one.${manual}` };
        return { updated: false, to: now, published, answer: `The WIRE agent & skills are already the newest version${now ? ` (v${now})` : ""}.` };
    } catch (error) {
        // The CLI's own error, never a progress line ("Updating marketplace "wire"...") or a warning printed before it.
        const lines = String(error?.said || error?.message || "").split(/\r?\n/).map(text => text.trim()).filter(text => text && !/(\.\.\.|…)$/.test(text) && !/^warning\b/i.test(text));
        const said = lines.filter(text => /\b(fail\w*|error|could ?n[o']t|cannot|can't|unable|denied|not found|does not exist)\b/i.test(text)).at(-1) ?? lines.at(-1);
        const reason = error?.code === "ENOENT" ? "the Copilot CLI wasn't found on this computer" : said || "the update command failed";
        return { updated: false, answer: `Couldn't update the WIRE agent & skills: ${reason.replace(/\.$/, "")}.\n\n${MANUAL}` };
    }
}
