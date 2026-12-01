import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { access, copyFile, lstat, mkdir, mkdtemp, readFile, realpath, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

async function install() {
    if (process.platform !== "win32") throw Error("The WIRE Windows host must be installed on native Windows.");
    const { values } = parseArgs({ options: { installation: { type: "string" }, "data-dir": { type: "string" },
        git: { type: "string" }, port: { type: "string", default: "4000" }, "start-installed": { type: "boolean" },
        "development-main": { type: "boolean" } } });
    if (values["development-main"] && values["start-installed"]) throw Error("A development binding cannot select an installed release launcher.");
    for (const name of ["installation", "data-dir"]) {
        if (!values[name] || !path.isAbsolute(values[name])) throw Error(`Supply an existing absolute --${name} directory.`);
    }
    if (!/^[1-9]\d{0,4}$/.test(values.port) || Number(values.port) > 65535) throw Error("Supply a port between 1 and 65535.");
    const root = await realpath(values.installation), store = await realpath(values["data-dir"]);
    if (!(await stat(store)).isDirectory() || !(await stat(path.join(root, ".git"))).isDirectory()) throw Error("Choose the original standalone clone and store.");
    await access(path.join(root, "lib", "update-launch.mjs"));
    const run = (file, args) => execFileSync(file, args, { timeout: 60000, windowsHide: true, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
    const gitPath = values.git ?? run(path.join(process.env.SystemRoot, "System32", "where.exe"), ["$PATH:git.exe"]).split(/\r?\n/)[0];
    if (!path.isAbsolute(gitPath) || path.basename(gitPath).toLowerCase() !== "git.exe") throw Error("Supply the absolute --git path to Git for Windows.");
    const git = await realpath(gitPath);
    if (!run(git, ["--version"]).startsWith("git version ")) throw Error("Git for Windows could not be verified.");
    const binding = { root, store, port: Number(values.port), git, node: await realpath(process.execPath), installed: values["start-installed"] === true,
        ...(values["development-main"] && { developmentMain: true }) };
    const bridge = new URL("managed.mjs", import.meta.url), source = new URL("WireHost.cs", import.meta.url);
    const id = createHash("sha256").update(JSON.stringify(binding)).update(await readFile(source)).update(await readFile(bridge)).digest("hex").slice(0, 20);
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
    const destination = path.join(base, id), stage = await mkdtemp(path.join(base, "install-"));
    try {
        const framework = process.arch === "ia32" ? "Framework" : "Framework64";
        const compiler = path.join(process.env.SystemRoot, "Microsoft.NET", framework, "v4.0.30319", "csc.exe");
        run(compiler, ["/nologo", "/target:winexe", "/optimize+", "/reference:System.Runtime.Serialization.dll",
            "/reference:System.Windows.Forms.dll", `/out:${path.join(stage, "WIRE.exe")}`, fileURLToPath(source)]);
        await copyFile(bridge, path.join(stage, "managed.mjs"));
        await writeFile(path.join(stage, "binding.json"), JSON.stringify(binding, null, 2));
        try { await rename(stage, destination); }
        catch (error) {
            if (!["EEXIST", "EPERM", "ENOTEMPTY"].includes(error.code)) throw error;
            throw Error(`This binding was not replaced. Check the existing Windows host at ${destination}.`);
        }
    } finally { await rm(stage, { recursive: true, force: true }); }
    console.log(path.join(destination, "WIRE.exe"));
}
try { await install(); }
catch (error) { console.error(error.stderr?.toString().trim() || error.stdout?.toString().trim() || error.message); process.exitCode = 1; }
