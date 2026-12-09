// The WIRE plugin is installed only as wire@wire from the wire marketplace (likamrat/wire), so Copilot's
// plugin Update fetches the released plugin. A copy installed from a folder (or owner/repo) has no
// marketplace: Copilot lists it as "wire", Update can't reach a newer release for it, and while it's
// enabled the user keeps that copy's version. A plugin candidate is tested through the same wire@wire by
// registering the marketplace at a test channel (likamrat/wire#<branch>) whose catalog pins that candidate;
// while it's pinned, Update installs the channel, never the release, so it must be returned afterwards.
export const PLUGIN = "wire@wire";
export const MARKETPLACE_REPO = "likamrat/wire";
const CHANNEL = /^[A-Za-z0-9][A-Za-z0-9._/-]*$/;

function marketplaceOf(source) {
    if (!source) return "missing";
    if (source.source === "github" && String(source.repo).toLowerCase() === MARKETPLACE_REPO) return "wire";
    if (source.source === "git" && /^https:\/\/github\.com\/likamrat\/wire(?:\.git)?\/?$/i.test(String(source.url))) return "wire";
    return "other";
}

export function channelOf(value) {
    if (value == null) return null;
    if (!CHANNEL.test(value)) throw new Error(`"${value}" isn't a branch or tag name of ${MARKETPLACE_REPO}.`);
    return value;
}

// What this Copilot home holds for WIRE's plugin, from its config.json and settings.json, measured against
// the expected channel: null for WIRE's released plugin.
export function pluginInstallState(config, settings, expected = null) {
    const entries = (Array.isArray(config?.installedPlugins) ? config.installedPlugins : []).filter(entry => entry?.name === "wire");
    const installed = entries.find(entry => entry.marketplace === "wire") ?? null;
    const copies = entries.filter(entry => !entry.marketplace);
    const source = settings?.extraKnownMarketplaces?.wire?.source;
    const marketplace = marketplaceOf(source);
    const channel = marketplace === "wire" && source.ref ? String(source.ref) : null;
    const enabled = Boolean(installed) && installed.enabled !== false && settings?.enabledPlugins?.[PLUGIN] !== false;
    const problems = [];
    if (marketplace === "missing") problems.push(`The wire marketplace (${MARKETPLACE_REPO}) isn't registered.`);
    if (marketplace === "other") problems.push(`A marketplace named "wire" is registered, but not from ${MARKETPLACE_REPO}.`);
    if (marketplace === "wire" && channel !== expected) {
        problems.push(channel
            ? `The wire marketplace is pinned to test channel "${channel}", so Update installs that instead of WIRE's released plugin.`
            : `The wire marketplace isn't on test channel "${expected}".`);
    }
    if (!installed) problems.push(`${PLUGIN} isn't installed.`);
    else if (!enabled) problems.push(`${PLUGIN} is installed but turned off.`);
    for (const copy of copies) {
        const from = copy.installed_source?.path ?? copy.installed_source?.repo ?? copy.source?.path ?? "an unknown source";
        problems.push(`A local copy of the plugin (v${copy.version ?? "?"}, from ${from}) is installed outside the marketplace, so Update can't reach it.`);
    }
    return { marketplace, channel, installed, enabled, copies, problems };
}

// The copilot commands that put wire@wire on the expected channel's plugin and turn it on. Changing
// channel re-registers the marketplace; "--force" uninstalls wire@wire with it, but keeps its plugin data.
// Local copies are removed separately, only once wire@wire is confirmed installed.
export function marketplaceSteps(state, expected = null) {
    if (state.marketplace === "other") throw new Error(`A marketplace named "wire" is registered from somewhere other than ${MARKETPLACE_REPO}. Remove it with "copilot plugin marketplace remove wire", then run this again.`);
    if (state.marketplace === "wire" && state.channel === expected) {
        return [
            ["plugin", "marketplace", "update", "wire"],
            state.installed ? ["plugin", "update", PLUGIN] : ["plugin", "install", PLUGIN],
            ["plugin", "enable", PLUGIN],
        ];
    }
    return [
        ...(state.marketplace === "missing" ? [] : [["plugin", "marketplace", "remove", "wire", "--force"]]),
        ["plugin", "marketplace", "add", expected ? `${MARKETPLACE_REPO}#${expected}` : MARKETPLACE_REPO],
        ["plugin", "install", PLUGIN],
        ["plugin", "enable", PLUGIN],
    ];
}
