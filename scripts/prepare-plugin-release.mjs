// Sets the WIRE plugin's version and marketplace pin for a release: node scripts/prepare-plugin-release.mjs v0.2.8
// Commit the result to main before preparing that release; scripts/prepare-release.mjs checks it.
import { writePluginRelease } from "../lib/plugin-release.mjs";

try {
    const tag = process.argv[2];
    await writePluginRelease(tag, new URL("../", import.meta.url));
    console.log(`Plugin set to ${tag}. Commit plugin/plugin.json and .github/plugin/marketplace.json, then prepare the release from that commit.`);
} catch (error) {
    console.error(error.message);
    process.exitCode = 1;
}
