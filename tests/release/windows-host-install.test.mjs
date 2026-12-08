import test from "node:test";
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const installer = fileURLToPath(new URL("../../scripts/windows-host/install.mjs", import.meta.url));
const fallback = " WIRE starts hidden through Node.js instead and works the same.";

async function fixture(t) {
    const tmp = await mkdtemp(path.join(os.tmpdir(), "wire-host-install-"));
    t.after(() => rm(tmp, { recursive: true, force: true }));
    const installation = path.join(tmp, "installation"), store = path.join(tmp, "store"), appData = path.join(tmp, "appdata");
    for (const dir of [path.join(installation, "lib"), path.join(installation, "scripts", "windows-host"), store, appData]) await mkdir(dir, { recursive: true });
    await writeFile(path.join(installation, "lib", "update-launch.mjs"), "");
    await writeFile(path.join(installation, "scripts", "windows-host", "background.mjs"), "");
    execFileSync("git", ["init", "-q", installation]);
    const git = execFileSync("where.exe", ["git.exe"], { encoding: "utf8" }).split(/\r?\n/)[0].trim();
    return { appData, args: ["--installation", installation, "--data-dir", store, "--port", "4799", "--git", git] };
}

async function nodeHost(lines) {
    assert.match(lines.at(-1), /\\WIRE\\WindowsHost\\[0-9a-f]{20}\\binding\.json$/);
    const home = path.dirname(lines.at(-1));
    assert.deepEqual(await readdir(path.dirname(home)), [path.basename(home)], "the install stage was removed");
    assert.deepEqual(await readdir(home), ["binding.json"], "no WIRE.exe is left for the plugin to start");
    const binding = JSON.parse(await readFile(lines.at(-1), "utf8"));
    assert.equal(binding.launcher, "node");
    assert.equal(binding.fallback, lines[0].slice("WIRE-HOST-NOTICE: ".length));
}

test("without csc.exe, the Windows host installs WIRE's Node.js launcher and says what was missing", { skip: process.platform !== "win32" }, async t => {
    const { appData, args } = await fixture(t);
    const { install } = await import("../../scripts/windows-host/install.mjs");
    const saved = process.env.LOCALAPPDATA;
    process.env.LOCALAPPDATA = appData;
    t.after(() => { process.env.LOCALAPPDATA = saved; });
    const lines = await install(args, { compiler: path.join(appData, "no-framework", "csc.exe") });
    assert.equal(lines[0], `WIRE-HOST-NOTICE: Windows couldn't build WIRE.exe, WIRE's small Windows launcher (csc.exe isn't on this computer).${fallback}`);
    await nodeHost(lines);
});

test("when Windows refuses to run the built WIRE.exe, the host falls back to Node.js and says so", { skip: process.platform !== "win32" }, async t => {
    const { appData, args } = await fixture(t);
    // A deny-execute permission on this temporary folder refuses WIRE.exe the way app control does, without changing any policy.
    const hosts = path.join(appData, "WIRE", "WindowsHost");
    await mkdir(hosts, { recursive: true });
    execFileSync("icacls.exe", [hosts, "/deny", `${process.env.USERDOMAIN}\\${process.env.USERNAME}:(OI)(CI)(X)`], { windowsHide: true, stdio: "ignore" });
    const env = { ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^localappdata$/i.test(key))), LOCALAPPDATA: appData };
    const { stdout } = await promisify(execFile)(process.execPath, [installer, ...args], { env, windowsHide: true });
    const lines = stdout.trim().split(/\r?\n/);
    assert.match(lines[0], new RegExp(`^WIRE-HOST-NOTICE: Windows blocked WIRE\\.exe, WIRE's small Windows launcher, from running \\(Windows refused WIRE\\.exe: E[A-Z]+\\)\\. An app-control policy usually does this\\.${fallback.replaceAll(".", "\\.")}$`));
    await nodeHost(lines);
});
