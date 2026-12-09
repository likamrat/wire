// Whether this WIRE plugin runs from a local copy. Copilot keeps a marketplace install in
// installed-plugins/<marketplace>/<plugin> and a copy installed from a folder (or owner/repo) in
// installed-plugins/_direct/<id>. Only the marketplace install (wire@wire) gets new versions from Update.
// A plugin loaded with --plugin-dir runs from its own folder and isn't an install, so it isn't flagged.
import { fileURLToPath } from "node:url";

export const LOCAL_COPY_FIX = "copilot plugin marketplace add likamrat/wire; copilot plugin install wire@wire; copilot plugin enable wire@wire; copilot plugin uninstall wire@";

export function pluginSource(root = fileURLToPath(new URL("../../../", import.meta.url))) {
    const parts = String(root).split(/[\\/]+/).map(part => part.toLowerCase());
    const at = parts.lastIndexOf("installed-plugins");
    if (at < 0 || parts[at + 1] !== "_direct") return null;
    return {
        localCopy: true,
        notice: "This WIRE plugin is a local copy, so Copilot's Update can't bring you new versions. To switch to the WIRE marketplace, run this in a terminal (PowerShell or WSL), then reload extensions in the Copilot app:",
        fix: LOCAL_COPY_FIX,
    };
}
