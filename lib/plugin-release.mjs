// The WIRE plugin's version follows WIRE's release, and its marketplace entry pins that release's tag,
// so Copilot's plugin Update installs exactly the released plugin.
import { readFile, writeFile } from "node:fs/promises";

export const MARKETPLACE_PATH = ".github/plugin/marketplace.json";
export const PLUGIN_MANIFEST_PATH = "plugin/plugin.json";
// A plugin-only update between WIRE releases uses vX.Y.Z-plugin.N, where X.Y.Z is the next WIRE
// release: it sorts above the installed release and below the next one, and isn't a WIRE release tag.
const TAG = /^v(\d+\.\d+\.\d+(?:-plugin\.[1-9]\d*)?)$/;

export function versionOf(tag) {
    const match = TAG.exec(tag ?? "");
    if (!match) throw new Error("Use a release tag like v0.2.8, or v0.2.9-plugin.1 for a plugin-only update.");
    return match[1];
}

export function marketplaceFor(tag, description) {
    return {
        name: "wire",
        owner: { name: "likamrat" },
        metadata: { description: "WIRE (Work IQ Request Explorer) for GitHub Copilot." },
        plugins: [{
            name: "wire",
            version: versionOf(tag),
            description,
            source: { source: "github", repo: "likamrat/wire", ref: tag, path: "plugin" },
        }],
    };
}

// What's wrong with these files for this release, or an empty list.
export function pluginReleaseProblems(tag, manifest, marketplace) {
    const version = versionOf(tag), problems = [];
    if (manifest?.version !== version) problems.push(`${PLUGIN_MANIFEST_PATH} version is ${manifest?.version ?? "missing"}, not ${version}`);
    const entry = marketplace?.plugins?.find(plugin => plugin.name === "wire");
    if (marketplace?.name !== "wire" || !entry) problems.push(`${MARKETPLACE_PATH} has no "wire" plugin in a "wire" marketplace`);
    else {
        if (entry.version !== version) problems.push(`${MARKETPLACE_PATH} lists version ${entry.version ?? "missing"}, not ${version}`);
        const source = entry.source ?? {};
        if (source.source !== "github" || source.repo !== "likamrat/wire" || source.ref !== tag || source.path !== "plugin") {
            problems.push(`${MARKETPLACE_PATH} must install likamrat/wire at ${tag}, path plugin`);
        }
    }
    return problems;
}

export async function writePluginRelease(tag, root) {
    const manifestFile = new URL(PLUGIN_MANIFEST_PATH, root), marketplaceFile = new URL(MARKETPLACE_PATH, root);
    const manifest = JSON.parse(await readFile(manifestFile, "utf8"));
    manifest.version = versionOf(tag);
    await writeFile(manifestFile, JSON.stringify(manifest, null, 4) + "\n");
    await writeFile(marketplaceFile, JSON.stringify(marketplaceFor(tag, manifest.description), null, 2) + "\n");
}
