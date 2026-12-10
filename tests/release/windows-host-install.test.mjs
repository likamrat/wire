import test from "node:test";
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { once } from "node:events";
import net from "node:net";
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

test("WIRE's port is chosen free, from WIRE_PORT when set, past other WIRE records, and kept for its own store", async t => {
    const { choosePort, recordedPorts, portBusy, startPort } = await import("../../lib/choose-port.mjs");
    const none = async () => new Set();
    assert.equal(startPort({}), 4000);
    assert.equal(startPort({ WIRE_PORT: "4790" }), 4790);
    assert.throws(() => startPort({ WIRE_PORT: "65500" }), /WIRE_PORT must be/);
    const checked = [];
    const busy = async port => { checked.push(port); return port === 4001; };
    assert.equal(await choosePort({ env: {}, reserved: [4000], busy, windows: none }), 4002, "4000 is another WIRE's, 4001 another program's");
    assert.deepEqual(checked, [4001, 4002]);
    assert.equal(await choosePort({ env: { WIRE_PORT: "4790" }, busy: async () => false, windows: none }), 4790);
    assert.equal(await choosePort({ env: {}, busy: async () => false, windows: async () => new Set([4000]) }), 4001, "in WSL, a Windows listener counts");
    assert.equal(await choosePort({ reuse: 4321, busy: () => assert.fail("checked"), windows: none }), 4321, "a store keeps its recorded port");
    await assert.rejects(choosePort({ env: {}, busy: async () => true, windows: none }), /No free port was found from 4000 to 4099/);
    const base = await mkdtemp(path.join(os.tmpdir(), "wire-hosts-"));
    t.after(() => rm(base, { recursive: true, force: true }));
    for (const [name, binding] of Object.entries({ a: { port: 4000, store: "C:\\Data" }, b: { port: 4002, store: "C:\\Other" }, c: { port: 4100, store: "C:\\Data", developmentMain: true } })) {
        await mkdir(path.join(base, name));
        await writeFile(path.join(base, name, "binding.json"), JSON.stringify(binding));
    }
    assert.deepEqual(await recordedPorts(base, "c:\\data"), { reuse: 4000, reserved: [4002, 4100] });
    const server = net.createServer().listen(0, "127.0.0.1");
    await once(server, "listening");
    t.after(() => server.close());
    assert.equal(await portBusy(server.address().port), true);
});

test("--port auto --copilot records the chosen port and the plugin's mark, and says which port", { skip: process.platform !== "win32" }, async t => {
    const { appData, args } = await fixture(t);
    const { install } = await import("../../scripts/windows-host/install.mjs");
    const saved = process.env.LOCALAPPDATA;
    process.env.LOCALAPPDATA = appData;
    t.after(() => { process.env.LOCALAPPDATA = saved; });
    const other = path.join(appData, "WIRE", "WindowsHost", "other");
    await mkdir(other, { recursive: true });
    await writeFile(path.join(other, "binding.json"), JSON.stringify({ port: 4000, store: "C:\\Someone else" }));
    const chosen = [];
    const auto = args.map(value => value === "4799" ? "auto" : value).concat("--copilot");
    const lines = await install(auto, { compiler: path.join(appData, "no-framework", "csc.exe"), choose: async records => { chosen.push(records); return 4001; } });
    assert.deepEqual(chosen, [{ reuse: null, reserved: [4000] }]);
    assert.equal(lines[1], "WIRE-PORT: 4001");
    const binding = JSON.parse(await readFile(lines.at(-1), "utf8"));
    assert.equal(binding.port, 4001);
    assert.equal(binding.copilot, true);
    await assert.rejects(install([...auto, "--development-main"]), /isn't the Copilot plugin's WIRE/);
    await assert.rejects(install(args.map(value => value === "4799" ? "40000x" : value)), /or auto/);
});

test("a launcher folder Windows holds for a moment, or the same launcher already in place, still installs; a different one is refused plainly", { skip: process.platform !== "win32" }, async t => {
    const { appData, args } = await fixture(t);
    const { install } = await import("../../scripts/windows-host/install.mjs");
    const { rename } = await import("node:fs/promises");
    const saved = process.env.LOCALAPPDATA;
    process.env.LOCALAPPDATA = appData;
    t.after(() => { process.env.LOCALAPPDATA = saved; });
    const compiler = path.join(appData, "no-framework", "csc.exe");
    // Antivirus scanning the new launcher makes Windows refuse the move for a moment.
    let refused = 0;
    const busy = async (from, to) => { if (refused++ < 2) throw Object.assign(new Error("operation not permitted"), { code: "EPERM" }); return rename(from, to); };
    const first = await install(args, { compiler, move: busy, pause: async () => {} });
    assert.equal(refused, 3);
    await nodeHost(first);
    assert.equal(first[1], "WIRE-HOST-MOVE: Windows refused the launcher folder's move 2 time(s) (EPERM, EPERM); it moved on try 3.");
    // Setup run again (Try again, or a second chat) finds the same launcher already in place, and says when it was made.
    const again = await install(args, { compiler });
    assert.equal(again.at(-1), first.at(-1));
    assert.match(again[1], /^WIRE-HOST-MOVE: Windows refused the launcher folder's move \(E[A-Z]+\): the same launcher was already in place, created \d{4}-\d\d-\d\dT/);
    await nodeHost(first);
    // A different launcher in that folder is never replaced, and the message says what to do without a command line.
    await writeFile(first.at(-1), JSON.stringify({ port: 1 }));
    await assert.rejects(install(args, { compiler }), error => {
        assert.match(error.message, /^WIRE's Windows launcher wasn't registered: a different launcher is already in its folder, so nothing was replaced\./);
        assert.doesNotMatch(error.message, /install\.mjs|--installation/);
        return true;
    });
    // Windows that keeps refusing the move gets a plain message too.
    const always = async () => { throw Object.assign(new Error("operation not permitted"), { code: "EPERM" }); };
    await rm(path.dirname(first.at(-1)), { recursive: true, force: true });
    await assert.rejects(install(args, { compiler, move: always, pause: async () => {} }),
        /^Error: WIRE's Windows launcher wasn't registered: Windows kept its new folder in use \(EPERM, 13 tries\), often while antivirus checks it\. Nothing was changed\. Try again in a minute\.$/);
    assert.deepEqual((await readdir(path.join(appData, "WIRE", "WindowsHost"))).filter(name => name.startsWith("install-")), [], "no install stage is left");
});

test("release bundles keep the names and SHA256SUMS format plugin setup downloads and checks", async t => {
    const { bundleName, writeSums, buildBundles } = await import("../../scripts/build-release-bundle.mjs");
    assert.equal(bundleName("v0.2.16", "win32"), "wire-v0.2.16-win32-x64.tar.gz");
    assert.equal(bundleName("v0.2.16", "linux"), "wire-v0.2.16-linux-x64.tar.gz");
    const out = await mkdtemp(path.join(os.tmpdir(), "wire-bundles-"));
    t.after(() => rm(out, { recursive: true, force: true }));
    await writeFile(path.join(out, "wire-v0.2.16-win32-x64.tar.gz"), "windows");
    await writeFile(path.join(out, "wire-v0.2.16-linux-x64.tar.gz"), "linux");
    await writeFile(path.join(out, "notes.txt"), "not a bundle");
    await writeSums(out);
    const sha = text => createHash("sha256").update(text).digest("hex");
    assert.equal(await readFile(path.join(out, "SHA256SUMS"), "utf8"),
        `${sha("linux")}  wire-v0.2.16-linux-x64.tar.gz\n${sha("windows")}  wire-v0.2.16-win32-x64.tar.gz\n`);
    await assert.rejects(buildBundles({ tag: "main", out }), /release tag/);
    await assert.rejects(buildBundles({ tag: "v0.2.16", out, platforms: ["darwin"] }), /Unknown platform/);
});

test("start-quiet and stop-quiet never show a dialog: a refusal goes to last-error.txt in plain words, and Stop reaches WIRE the plugin started hidden", { skip: process.platform !== "win32", timeout: 120000 }, async t => {
    const { appData, args } = await fixture(t);
    const { install } = await import("../../scripts/windows-host/install.mjs");
    const saved = process.env.LOCALAPPDATA;
    process.env.LOCALAPPDATA = appData;
    t.after(() => { process.env.LOCALAPPDATA = saved; });
    const lines = await install(args);
    assert.match(lines.at(-1), /\\WIRE\.exe$/, "this test needs csc.exe and a WIRE.exe Windows will run");
    const home = path.dirname(lines.at(-1)), exe = lines.at(-1), errorFile = path.join(home, "last-error.txt");
    assert.equal(JSON.parse(await readFile(path.join(home, "binding.json"), "utf8")).quietStart, true);
    // A dialog would wait for a click, so the run would end only at its timeout.
    const quietly = (...extra) => promisify(execFile)(exe, extra, { windowsHide: true, timeout: 30000 }).then(() => 0, error => {
        assert.notEqual(error.killed, true, `WIRE.exe ${extra.join(" ")} waited, as a dialog would`);
        return error.code;
    });
    // This fixture installation has no launcher, so WIRE can't start.
    assert.equal(await quietly("start-quiet"), 1);
    assert.equal(await readFile(errorFile, "utf8"), "WIRE couldn't check its installation, so it didn't start. Nothing was changed. If this keeps happening, report it at https://github.com/likamrat/wire/issues with this message.");
    await rm(errorFile);
    assert.equal(await quietly("stop-quiet"), 0, "nothing to stop");
    assert.equal(existsSync(errorFile), false);
    // WIRE started through background.mjs answers a stop on the host's pipe.
    const heard = [];
    const hidden = net.createServer(socket => socket.on("data", text => { heard.push(String(text)); socket.end("closed\n"); }));
    hidden.listen(`\\\\.\\pipe\\WIRE-host-${path.basename(home)}`);
    await once(hidden, "listening");
    t.after(() => hidden.close());
    assert.equal(await quietly("stop-quiet"), 0);
    assert.deepEqual(heard, ["stop\n"]);
});
