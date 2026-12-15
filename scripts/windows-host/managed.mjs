import { readFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

// Standard input is an anonymous pipe held only by the GUI owner. Its EOF is
// a graceful stop request, including if that owner exits during admission.
let stopping = false;
const stoppingStart = new AbortController();
const requested = new Promise(resolve => process.stdin.once("end", () => { stopping = true; stoppingStart.abort(); resolve("stop"); }));
process.stdin.resume();
try {
    const binding = JSON.parse(await readFile(new URL("binding.json", import.meta.url), "utf8"));
    const launcher = await import(binding.testBuild ? new URL("./lib/update-launch.mjs", import.meta.url)
        : pathToFileURL(path.join(binding.root, "lib", "update-launch.mjs")));
    const operands = process.argv.slice(2);
    if (operands.length && (!binding.developmentMain || binding.installed || operands.length !== 1 || !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(operands[0])))
        throw Object.assign(new Error("Only a development binding can start a selected full main revision."), { code: "WIRE_LAUNCH" });
    if (binding.developmentMain && (binding.installed || typeof launcher.launchDevelopmentInstallation !== "function"))
        throw Object.assign(new Error("The original launcher does not support development enrollment. No release installation was converted."), { code: "WIRE_LAUNCH" });
    const owner = binding.developmentMain
        ? await launcher.launchDevelopmentInstallation(binding.root, binding.port, operands[0], stoppingStart.signal)
        : await launcher.launchInstallation(binding.root, [...(binding.installed ? ["--start-installed", binding.root] : []), "--port", String(binding.port)],
            { testBuild: binding.testBuild, signal: stoppingStart.signal });
    if (!owner) throw Object.assign(new Error("This is not a clean, managed WIRE installation on official main. No manual writer was started."),
        { code: "WIRE_LAUNCH" });
    if (!stopping) console.log("WIRE-HOST-READY");
    if (await Promise.race([requested, owner.finished]) === "stop") await owner.stop();
    process.exitCode = await owner.finished;
    if (process.exitCode !== 0) console.error("WIRE-HOST-ERROR: WIRE stopped unexpectedly. Open WIRE again to restart it.");
} catch (error) {
    console.error("WIRE-HOST-ERROR: " + (error.code === "WIRE_LAUNCH" ? error.message
        : "WIRE couldn't check its installation, so it didn't start. Nothing was changed. If this keeps happening, report it at https://github.com/likamrat/wire/issues with this message."));
    process.exitCode = 1;
} finally {
    process.stdin.destroy();
}
