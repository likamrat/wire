import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { readFile, realpath } from "node:fs/promises";
import path from "node:path";
import { codePath, privateError } from "./update-launch-state.mjs";

const git = promisify(execFile);
export async function validateArtifact({ root, directory, base, source }, ref) {
    const location = codePath(root, directory, ref, base);
    if ((await source.inspectInstallation(root)).installed !== base) throw privateError("The original checkout changed. Review it manually before updating.");
    if (await realpath(location) !== location) throw privateError("The staged code directory moved. No runtime was started.");
    if (ref.slot !== null) {
        const run = async (...args) => (await git("git", ["--no-optional-locks", ...args],
            { cwd: location, timeout: 30000, windowsHide: true })).stdout.trim();
        if (await run("rev-parse", "--verify", "HEAD^{commit}") !== ref.commit
            || await run("status", "--porcelain=v1", "--untracked-files=normal")) {
            throw privateError("The staged code changed. No replacement was started.");
        }
    }
    const file = "lib/update-compatibility.json";
    const contract = await readFile(path.join(root, file));
    const parsed = JSON.parse(contract);
    if (Object.keys(parsed).sort().join() !== "canvasAdapterProtocol,launcherProtocol,storeReadWriteProtocol"
        || parsed.launcherProtocol !== 1 || parsed.storeReadWriteProtocol !== 2 || parsed.canvasAdapterProtocol !== 1
        || !contract.equals(await readFile(path.join(location, file)))) {
        throw privateError("The launcher, store or canvas protocol changed. Update this installation manually.");
    }
    return location;
}
