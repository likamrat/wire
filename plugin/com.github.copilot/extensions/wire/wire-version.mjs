// Whether the user's WIRE agent & skills (this plugin) are behind the published release, or out of step with their WIRE, said once
// per session in one line; and the update the user asks for, run through Copilot's own plugin command. Never blocks an answer:
// the check runs in the background, at most once a day, and a failed or offline check says nothing.
import { execFile } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { pluginSource } from "./wire-plugin-source.mjs";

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

// After either update, the agent & skills a chat already started with stay as they were: a new session loads the new ones.
const NEW_SESSION = "start a new session with the WIRE agent";
const SELF_UPDATE = `or run \`${UPDATE_COMMAND}\` in a terminal; then ${NEW_SESSION}.`;
const FROM_FOLDER = "installed from a folder, so Copilot can't update them. Ask me how to switch to the WIRE marketplace.";

// The one line for the user, or null: a newer WIRE agent & skills first, then WIRE and its agent & skills out of step.
// `offer`: the line offers to update them, so the user's yes to it on a later turn is their consent (no second question).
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

// The update offer a shown notice made in this chat (each chat runs its own plugin process), spent by the update it allows.
const OFFER_MS = 30 * 60 * 1000;
let noticeOfferedAt = null;
export function takeNoticeOffer(now = Date.now()) {
    const at = noticeOfferedAt;
    noticeOfferedAt = null;
    return Number.isFinite(at) && now - at <= OFFER_MS && now >= at;
}

// Once per session: the check starts at once and in the background; a tool result carries the line only when it's ready.
export function createVersionNotice({ installed = installedVersion(), latest, health, localCopy = pluginSource(), now = () => Date.now() }) {
    let notice = null, shown = false;
    const ready = Promise.all([Promise.resolve().then(latest).catch(() => null), Promise.resolve().then(health).catch(() => null)])
        .then(([published, body]) => { notice = versionNotice({ installed, latest: published, health: body, localCopy }); }).catch(() => {});
    const line = () => shown ? null : notice?.line ?? null;
    return {
        ready,
        pending: line,
        // The line once the check is done, or what there is after `ms`: an offline check never holds an answer up for longer.
        async settled(ms) { await Promise.race([ready, new Promise(resolve => setTimeout(resolve, ms).unref?.())]); return line(); },
        shown() { if (!notice || shown) return; shown = true; if (notice.offer) noticeOfferedAt = now(); },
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

// The user's yes to an update: `userAgreed` from the agent counts only after this plugin asked in the same chat (the first call
// returns the question) within the last half hour, and it's spent by the update it starts. Kept in a file, by chat, so a resumed
// chat or a restarted plugin still knows it asked. Copilot's own approval isn't the consent: autopilot with every permission
// allowed never shows it.
export function createUpdateConsent({ file = null, now = () => Date.now() } = {}) {
    const memory = new Map();
    const read = async () => { if (!file) return memory; try { return new Map(Object.entries(JSON.parse(await readFile(file, "utf8")))); } catch { return new Map(); } };
    const write = async offers => {
        for (const [chat, at] of offers) if (!(now() - at <= OFFER_MS)) offers.delete(chat);
        if (!file) return;
        try { await mkdir(path.dirname(file), { recursive: true }); await writeFile(file, JSON.stringify(Object.fromEntries(offers))); } catch {}
    };
    return {
        async offer(chat) { const offers = await read(); offers.set(String(chat), now()); await write(offers); },
        async take(chat) { const offers = await read(), at = offers.get(String(chat)); offers.delete(String(chat)); await write(offers); return Number.isFinite(at) && now() - at <= OFFER_MS && now() >= at; },
        async clear(chat) { const offers = await read(); if (offers.delete(String(chat))) await write(offers); },
    };
}
const consentForPlugin = createUpdateConsent({ file: process.env.COPILOT_PLUGIN_DATA ? path.join(process.env.COPILOT_PLUGIN_DATA, "update-offers.json") : null });

// Updates wire@wire through Copilot's own commands (the catalog first, then the plugin), the way scripts/install-plugin.mjs
// does for an existing install, and says the result in one line. It checks the published catalog first: nothing to update
// is said at once, and an update is asked about before anything changes (a later call with the user's yes runs it).
// The user's own message already says to go ahead without being asked ("you don't need to ask me", "go ahead", "no need to confirm"):
// read from what they typed, never from the agent, so it's their consent.
export const PREAPPROVED = /\b(?:(?:don'?t|do not|no need to|without|needn'?t)\s+(?:(?:need|have)\s+to\s+)?(?:ask|asking|confirm|confirming|check(?:ing)? with)\b|go ahead\b|just (?:do|update|install)\b)/i;
// The user's own message says no ("No, thanks", "not now", "don't update it"): nothing is updated or asked, whatever else is claimed.
export const REFUSED = /^\s*(?:no|nope|nah)\s*(?:[.,!]|$)|^\s*(?:not now|not yet|later|never ?mind|cancel)\b|\b(?:don'?t|do not|never)\s+(?:update|upgrade|install)\b/i;

export async function updatePlugin({ run = args => runCli(copilotCli(), args), installed = installedVersion(), localCopy = null, latest = () => publishedVersion(),
    userAgreed = false, said = "", chat = "this chat", consent = consentForPlugin, noticeOffer = () => takeNoticeOffer() } = {}) {
    // One command per line; the last one ends in "wire@" on purpose, which reads as cut off unless it's said.
    if (localCopy) return { updated: false, answer: `${localCopy.notice}\n\n\`\`\`\n${localCopy.fix.split(/;\s*/).join("\n")}\n\`\`\`\n\nThe last command ends in "wire@" on purpose: it removes only the local copy and keeps wire@wire.` };
    const declined = `Nothing changed: the WIRE agent & skills stay at ${installed ? `v${installed}` : "the version you have"}.`;
    if (REFUSED.test(String(said ?? ""))) {
        await consent.clear(chat);
        noticeOffer();
        return { updated: false, answer: declined };
    }
    const published = await Promise.resolve().then(latest).catch(() => null);
    if (installed && published && compareVersions(installed, published) >= 0) {
        await consent.clear(chat);
        return { updated: false, to: installed, published, answer: `The WIRE agent & skills are already the newest version (v${installed}).` };
    }
    const approved = PREAPPROVED.test(String(said ?? ""));
    // A yes counts after this plugin offered the update in this chat: its own question, or the update note an earlier answer ended with.
    if (!approved && !(userAgreed && (await consent.take(chat) || noticeOffer()))) {
        await consent.offer(chat);
        // One plain question: what changes, then yes or no.
        const from = installed ? ` from v${installed}` : "";
        const question = published ? `This updates the WIRE agent & skills in Copilot${from} to v${published}. WIRE itself doesn't change. Update now?`
            : `This runs Copilot's update for the WIRE agent & skills${installed ? ` (now v${installed})` : ""}; WIRE couldn't check which version is published. WIRE itself doesn't change. Update now?`;
        return { updated: false, installed, published, question, choices: ["Yes, update", "No"],
            closingSentence: `Waiting for your yes to update the WIRE agent & skills${installed ? ` from v${installed}` : ""}${published ? ` to v${published}` : ""}.`,
            declined,
            next: "Nothing has been updated. Required, in autopilot too: ask `question` once with ask_user, offering `choices`. If no answer comes (ask_user isn't available or the user is away), your whole reply is `question` as written, "
                + "with nothing before or after it (no line about why you ask, that nothing changed or that they weren't there), and task_complete's summary is `closingSentence`, never the question again. "
                + "Only after they choose \"Yes, update\", call wire_update again with userAgreed true; your reply is then that call's `answer`. If they choose \"No\", your whole reply is `declined`." };
    }
    await consent.clear(chat);
    const versionIn = listing => /wire@wire \(v([^)\s]+)\)/.exec(String(listing ?? ""))?.[1] ?? null;
    try {
        await run(["plugin", "marketplace", "update", "wire"]);
        await run(["plugin", "update", "wire@wire"]);
        const now = versionIn(await run(["plugin", "list"])) ?? installed;
        if (now && installed && compareVersions(now, installed) === 1)
            return { updated: true, from: installed, to: now, answer: `Updated the WIRE agent & skills from v${installed} to v${now}. To use them, ${NEW_SESSION}.` };
        // "Newest" only when the published catalog says so: Copilot's update can finish without installing the version it offers.
        const manual = `\n\nTo update them yourself, run this in a terminal, then ${NEW_SESSION}:\n\n\`\`\`\n${UPDATE_COMMAND}\n\`\`\``;
        if (now && published && compareVersions(now, published) === -1)
            return { updated: false, to: now, published, answer: `Copilot's update finished, but the WIRE agent & skills are still v${now} and v${published} is published.${manual}` };
        if (!published) return { updated: false, to: now, answer: `Copilot's update finished${now ? ` and the WIRE agent & skills are v${now}` : ""}. WIRE couldn't read the published version to check for a newer one.${manual}` };
        return { updated: false, to: now, published, answer: `The WIRE agent & skills are already the newest version${now ? ` (v${now})` : ""}.` };
    } catch (error) {
        // The CLI's own error, never a progress line ("Updating marketplace "wire"...") or a warning printed before it.
        const lines = String(error?.said || error?.message || "").split(/\r?\n/).map(text => text.trim()).filter(text => text && !/(\.\.\.|…)$/.test(text) && !/^warning\b/i.test(text));
        const said = lines.filter(text => /\b(fail\w*|error|could ?n[o']t|cannot|can't|unable|denied|not found|does not exist)\b/i.test(text)).at(-1) ?? lines.at(-1);
        const reason = error?.code === "ENOENT" ? "the Copilot CLI wasn't found on this computer" : said || "the update command failed";
        return { updated: false, answer: `Couldn't update the WIRE agent & skills: ${reason.replace(/\.$/, "")}.\n\nTo update them yourself, run this in a terminal, then ${NEW_SESSION}:\n\n\`\`\`\n${UPDATE_COMMAND}\n\`\`\`` };
    }
}
