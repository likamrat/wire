// The WIRE plugin is installed only as wire@wire from the wire marketplace (likamrat/wire), so Copilot's
// plugin Update fetches the released plugin. A copy installed from a folder (or owner/repo) has no
// marketplace: Copilot lists it as "wire", Update can't reach a newer release for it, and while it's
// enabled the user keeps that copy's version.
export const PLUGIN = "wire@wire";
export const MARKETPLACE_REPO = "likamrat/wire";

function marketplaceOf(source) {
    if (!source) return "missing";
    if (source.source === "github" && String(source.repo).toLowerCase() === MARKETPLACE_REPO) return "wire";
    if (source.source === "git" && /^https:\/\/github\.com\/likamrat\/wire(?:\.git)?\/?$/i.test(String(source.url))) return "wire";
    return "other";
}

// What this Copilot home holds for WIRE's plugin, from its config.json and settings.json.
export function pluginInstallState(config, settings) {
    const entries = (Array.isArray(config?.installedPlugins) ? config.installedPlugins : []).filter(entry => entry?.name === "wire");
    const installed = entries.find(entry => entry.marketplace === "wire") ?? null;
    const copies = entries.filter(entry => !entry.marketplace);
    const marketplace = marketplaceOf(settings?.extraKnownMarketplaces?.wire?.source);
    const enabled = Boolean(installed) && installed.enabled !== false && settings?.enabledPlugins?.[PLUGIN] !== false;
    const problems = [];
    if (marketplace === "missing") problems.push(`The wire marketplace (${MARKETPLACE_REPO}) isn't registered.`);
    if (marketplace === "other") problems.push(`A marketplace named "wire" is registered, but not from ${MARKETPLACE_REPO}.`);
    if (!installed) problems.push(`${PLUGIN} isn't installed.`);
    else if (!enabled) problems.push(`${PLUGIN} is installed but turned off.`);
    for (const copy of copies) {
        const from = copy.installed_source?.path ?? copy.installed_source?.repo ?? copy.source?.path ?? "an unknown source";
        problems.push(`A local copy of the plugin (v${copy.version ?? "?"}, from ${from}) is installed outside the marketplace, so Update can't reach it.`);
    }
    return { marketplace, installed, enabled, copies, problems };
}

// The copilot commands that put wire@wire on the marketplace's current release and turn it on.
// Local copies are removed separately, only once wire@wire is confirmed installed.
export function marketplaceSteps(state) {
    if (state.marketplace === "other") throw new Error(`A marketplace named "wire" is registered from somewhere other than ${MARKETPLACE_REPO}. Remove it with "copilot plugin marketplace remove wire", then run this again.`);
    return [
        state.marketplace === "missing" ? ["plugin", "marketplace", "add", MARKETPLACE_REPO] : ["plugin", "marketplace", "update", "wire"],
        state.installed ? ["plugin", "update", PLUGIN] : ["plugin", "install", PLUGIN],
        ["plugin", "enable", PLUGIN],
    ];
}
