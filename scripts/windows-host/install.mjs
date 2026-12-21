import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { access, copyFile, lstat, mkdir, mkdtemp, readFile, realpath, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { choosePort, portBusy, recordedPorts } from "../../lib/choose-port.mjs";

const bootstrap = ["background.mjs", "lib/update-launch.mjs", "lib/update-launch-state.mjs", "lib/update-launch-child.mjs",
    "lib/update-launch-artifact.mjs", "lib/update-source.mjs", "lib/wire-release.mjs", "lib/paths.mjs", "lib/runtime-endpoint.mjs"];
const verifyNotice = "Start the printed host, then run it with verify-shortcuts. Setup is incomplete until both Start WIRE and Stop WIRE are verified.";

async function registrationDigest(folder) {
    const hash = createHash("sha256");
    for (const name of ["WIRE.exe", "binding.json", "managed.mjs", ...bootstrap]) {
        const file = path.join(folder, name);
        if (!(await lstat(file)).isFile() || await realpath(file) !== file) throw Error("The test launcher files moved.");
        hash.update(createHash("sha256").update(await readFile(file)).digest());
    }
    return hash.digest("hex");
}

async function recoverRegistration(base, binding, receipt) {
    const invalid = () => Error("The selected test registration could not be verified. Keep WIRE stopped and inspect the original installation.");
    if (receipt.base !== base || !/^install-[A-Za-z0-9]{6}$/.test(receipt.stage) || !/^[0-9a-f]{20}$/.test(receipt.id)) throw invalid();
    const stage = path.join(base, receipt.stage), destination = path.join(base, receipt.id);
    const present = folder => lstat(folder).then(() => true, error => {
        if (error.code === "ENOENT") return false;
        throw error;
    });
    const published = await present(destination);
    if (published === await present(stage)) throw invalid();
    const folder = published ? destination : stage;
    if (await registrationDigest(folder) !== receipt.digest ||
        await readFile(path.join(folder, "binding.json"), "utf8") !== JSON.stringify(binding, null, 2)) throw invalid();
    if (!published) await rename(stage, destination);
    return [verifyNotice, path.join(destination, "WIRE.exe")];
}

// Returns the lines the command prints. Tests may name a compiler that is missing, as on a computer without csc.exe.
// --port auto chooses a free port (lib/choose-port.mjs) and prints "WIRE-PORT: <n>"; --copilot marks a host set up by the Copilot plugin.
export async function install(args = process.argv.slice(2), { compiler: chosenCompiler, choose = choosePort, move = rename,
    pause = ms => new Promise(resolve => setTimeout(resolve, ms)) } = {}) {
    if (process.platform !== "win32") throw Error("The WIRE Windows host must be installed on native Windows.");
    const { values } = parseArgs({ args, options: { installation: { type: "string" }, "data-dir": { type: "string" },
        git: { type: "string" }, port: { type: "string", default: "4000" }, "start-installed": { type: "boolean" },
        "development-main": { type: "boolean" }, copilot: { type: "boolean" },
        "test-version": { type: "string" }, "test-commit": { type: "string" }, "recover-test": { type: "boolean" } } });
    if (values["development-main"] && values["start-installed"]) throw Error("A development binding cannot select an installed release launcher.");
    if (values["development-main"] && values.copilot) throw Error("A development binding isn't the Copilot plugin's WIRE.");
    for (const name of ["installation", "data-dir"]) {
        if (!values[name] || !path.isAbsolute(values[name])) throw Error(`Supply an existing absolute --${name} directory.`);
    }
    const auto = values.port === "auto";
    const test = values["test-version"] !== undefined || values["test-commit"] !== undefined || values["recover-test"];
    if (test && (!values["start-installed"] || auto || !args.includes("--port")))
        throw Error("Test mode requires --start-installed and the original explicit --port.");
    if (!auto && (!/^[1-9]\d{0,4}$/.test(values.port) || Number(values.port) > 65535)) throw Error("Supply a port between 1 and 65535, or auto.");
    const root = await realpath(values.installation), store = await realpath(values["data-dir"]);
    if (!(await stat(store)).isDirectory() || !(await stat(path.join(root, ".git"))).isDirectory()) throw Error("Choose the original standalone clone and store.");
    await access(path.join(root, "lib", "update-launch.mjs"));
    const run = (file, args) => execFileSync(file, args, { timeout: 60000, windowsHide: true, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
    const gitPath = values.git ?? run(path.join(process.env.SystemRoot, "System32", "where.exe"), ["$PATH:git.exe"]).split(/\r?\n/)[0];
    if (!path.isAbsolute(gitPath) || path.basename(gitPath).toLowerCase() !== "git.exe") throw Error("Supply the absolute --git path to Git for Windows.");
    const git = await realpath(gitPath);
    if (!run(git, ["--version"]).startsWith("git version ")) throw Error("Git for Windows could not be verified.");
    const binding = { root, store, port: auto ? null : Number(values.port), git, node: await realpath(process.execPath), installed: values["start-installed"] === true,
        ...(values["development-main"] && { developmentMain: true }), ...(values.copilot && { copilot: true }),
        // This WIRE.exe accepts start-quiet and stop-quiet, which never show a dialog; the plugin starts it that way.
        quietStart: true };
    const appData = await realpath(process.env.LOCALAPPDATA), base = path.join(appData, "WIRE", "WindowsHost");
    for (const protectedRoot of [root, store]) {
        const relative = path.relative(protectedRoot, base);
        if (!relative || !relative.startsWith(".." + path.sep) && relative !== ".." && !path.isAbsolute(relative)) {
            throw Error("The host must be outside the installation and evidence store.");
        }
    }
    for (const dir of [path.join(appData, "WIRE"), base]) {
        await mkdir(dir).catch(error => { if (error.code !== "EEXIST") throw error; });
        const info = await lstat(dir);
        if (!info.isDirectory() || info.isSymbolicLink() || await realpath(dir) !== dir) throw Error("The WIRE host directory is not a local unredirected directory.");
    }
    if (auto) binding.port = await choose(await recordedPorts(base, store));
    const options = { base, auto, run, chosenCompiler, move, pause };
    if (!test) return registerHost(binding, options);
    const { installTestBuild } = await import("../../lib/update-launch.mjs");
    if (path.basename(binding.node).toLowerCase() !== "node.exe" || path.basename(binding.git).toLowerCase() !== "git.exe")
        throw Error("Test mode requires native node.exe and git.exe.");
    const { verifyTestShortcuts } = await import("../../plugin/com.github.copilot/extensions/wire/wire-launcher.mjs");
    const checkShortcuts = async () => {
        const result = await verifyTestShortcuts(binding, { appData: { windows: appData, local: appData } });
        if (!result?.verified || !result.start || !result.stop)
            throw Error(result?.message ?? "WIRE could not verify both Start WIRE and Stop WIRE. Test setup stopped.");
    };
    await checkShortcuts();
    const checkPort = async () => {
        if (await portBusy(binding.port)) throw Error("The original WIRE port is still in use. Test setup stopped.");
    };
    return installTestBuild(binding, { version: values["test-version"], stamp: values["test-commit"] },
        (selected, prepareSelection) => registerHost(selected, { ...options, prepareSelection, checkShortcuts, checkPort }),
        values["recover-test"] ? async (selected, receipt) => {
            await checkPort();
            return recoverRegistration(base, selected, receipt);
        } : null);
}

async function registerHost(binding, { base, auto, run, chosenCompiler, move, pause, checkShortcuts, checkPort, prepareSelection }) {
    const { root } = binding;
    const bridge = new URL("managed.mjs", import.meta.url), source = new URL("WireHost.cs", import.meta.url);
    const stage = await mkdtemp(path.join(base, "install-"));
    let destination, moved = null, preserve = false;
    try {
        const framework = process.arch === "ia32" ? "Framework" : "Framework64";
        const compiler = chosenCompiler ?? path.join(process.env.SystemRoot, "Microsoft.NET", framework, "v4.0.30319", "csc.exe");
        const exe = path.join(stage, "WIRE.exe");
        // App control (AppLocker, WDAC, Smart App Control) can refuse to build or run a new executable. WIRE then
        // starts through background.mjs with the Node.js it already uses, hidden and without a console.
        const why = (error, name) => error.code === "ENOENT" ? `${name} isn't on this computer`
            : typeof error.code === "string" ? `Windows refused ${name}: ${error.code}`
            : (`${error.stdout ?? ""}\n${error.stderr ?? ""}`.trim().split(/\r?\n/)[0] || `${name} exited with code ${error.status}`).slice(0, 200);
        let blocked = null;
        try {
            run(compiler, ["/nologo", "/target:winexe", "/optimize+", "/reference:System.Runtime.Serialization.dll",
                "/reference:System.Windows.Forms.dll", `/out:${exe}`, fileURLToPath(source)]);
        } catch (error) { blocked = `Windows couldn't build WIRE.exe, WIRE's small Windows launcher (${why(error, "csc.exe")})`; }
        if (!blocked) {
            try { run(exe, ["probe"]); }
            catch (error) { blocked = `Windows blocked WIRE.exe, WIRE's small Windows launcher, from running (${why(error, "WIRE.exe")}). An app-control policy usually does this`; }
        }
        if (blocked) {
            if (binding.developmentMain) throw Error(`${blocked}. A development host needs WIRE.exe, so nothing was installed.`);
            if (binding.testBuild) throw Error(`${blocked}. Test mode needs a working Start and Stop. The selected build was not changed.`);
            await access(path.join(root, "scripts", "windows-host", "background.mjs"));
            await rm(exe, { force: true });
            Object.assign(binding, { launcher: "node", fallback: `${blocked}. WIRE starts hidden through Node.js instead and works the same.` });
        }
        const hash = createHash("sha256").update(JSON.stringify(binding)).update(await readFile(source)).update(await readFile(bridge));
        if (binding.testBuild) {
            // The original installation's bootstrap cannot select a test slot.
            // Both Windows entry points need the reviewed selector before loading any slot.
            await mkdir(path.join(stage, "lib"));
            for (const name of bootstrap) {
                const bytes = await readFile(new URL(name.startsWith("lib/") ? `../../${name}` : name, import.meta.url));
                hash.update(bytes);
                await writeFile(path.join(stage, name), bytes);
            }
        }
        const id = hash.digest("hex").slice(0, 20);
        destination = path.join(base, id);
        if (!blocked) await copyFile(bridge, path.join(stage, "managed.mjs"));
        await writeFile(path.join(stage, "binding.json"), JSON.stringify(binding, null, 2));
        if (binding.testBuild) {
            await checkShortcuts();
            await checkPort();
            const digest = await registrationDigest(stage);
            const select = await prepareSelection({ base, stage: path.basename(stage), id, digest });
            preserve = true;
            try {
                select();
                await move(stage, destination);
            }
            catch (error) {
                throw Error(`Test registration was interrupted. Keep WIRE stopped and use the same installer arguments with --recover-test. ${error.message}`);
            }
            return [verifyNotice, path.join(destination, "WIRE.exe")];
        }
        // The folder's name is a hash of its contents, so one already there with the same binding is this launcher, put
        // there by an earlier or concurrent setup. Windows can refuse the move for a moment while antivirus checks the
        // new WIRE.exe, so a refused move is tried again before setup gives up.
        const refused = [];
        const same = async () => {
            try { return await readFile(path.join(destination, "binding.json"), "utf8") === JSON.stringify(binding, null, 2)
                && (blocked || (await stat(path.join(destination, "WIRE.exe"))).isFile()); } catch { return false; }
        };
        for (let attempt = 0; ; attempt++) {
            try {
                await move(stage, destination);
                if (refused.length) moved = `Windows refused the launcher folder's move ${refused.length} time(s) (${refused.join(", ")}); it moved on try ${refused.length + 1}.`;
                break;
            }
            catch (error) {
                if (!["EEXIST", "EPERM", "ENOTEMPTY", "EBUSY", "EACCES"].includes(error.code)) throw error;
                refused.push(error.code);
                if (await same()) {
                    const made = await stat(destination).then(info => info.birthtime.toISOString(), () => "at an unknown time");
                    moved = `Windows refused the launcher folder's move (${refused.join(", ")}): the same launcher was already in place, created ${made}.`;
                    break;
                }
                if (["EEXIST", "ENOTEMPTY"].includes(error.code) || await stat(path.join(destination, "binding.json")).then(() => true, () => false)) {
                    throw Error(`WIRE's Windows launcher wasn't registered: a different launcher is already in its folder, so nothing was replaced. `
                        + `Remove the folder ${destination} if you no longer use it, then try again.`);
                }
                if (attempt >= 12) {
                    throw Error(`WIRE's Windows launcher wasn't registered: Windows kept its new folder in use (${[...new Set(refused)].join(", ")}, ${refused.length} tries), often while antivirus checks it. `
                        + "Nothing was changed. Try again in a minute.");
                }
                await pause(Math.min(3000, 500 * (attempt + 1)));
            }
        }
    } finally { if (!preserve) await rm(stage, { recursive: true, force: true }); }
    return [...(binding.fallback ? [`WIRE-HOST-NOTICE: ${binding.fallback}`] : []), ...(moved ? [`WIRE-HOST-MOVE: ${moved}`] : []), ...(auto ? [`WIRE-PORT: ${binding.port}`] : []),
        path.join(destination, binding.fallback ? "binding.json" : "WIRE.exe")];
}
const invoked = process.argv[1] ? path.resolve(process.argv[1]) : "";
if (invoked.toLowerCase() === fileURLToPath(import.meta.url).toLowerCase()) {
    try { for (const line of await install()) console.log(line); }
    catch (error) { console.error(error.stderr?.toString().trim() || error.stdout?.toString().trim() || error.message); process.exitCode = 1; }
}
