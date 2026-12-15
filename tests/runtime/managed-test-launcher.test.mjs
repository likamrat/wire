import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createFindWire, createLauncher, findWindowsHost, relinkToInstalled } from "../../plugin/com.github.copilot/extensions/wire/wire-launcher.mjs";
import { locateWire } from "../../plugin/com.github.copilot/extensions/wire/wire-locate.mjs";

const testBuild = { version: "1.2.3-test.1", stamp: "a".repeat(40), commit: "b".repeat(40), slot: "11111111-2222-4333-8444-555555555555" };

async function installation(t) {
    const local = await mkdtemp(path.join(os.tmpdir(), "wire-test-launch-"));
    t.after(() => rm(local, { recursive: true, force: true }));
    const data = { local, windows: "C:\\Local" }, appData = async () => data;
    const binding = { root: "C:\\Local\\installed", store: "C:\\Local\\store", port: 4321, git: "C:\\Git\\git.exe",
        node: "C:\\Node\\node.exe", copilot: true, installed: true, quietStart: true };
    async function add(name, extra, time) {
        const home = path.join(local, "WIRE", "WindowsHost", name);
        await mkdir(home, { recursive: true });
        const file = path.join(home, "binding.json");
        await writeFile(file, JSON.stringify({ ...binding, ...extra }));
        await utimes(file, time, time);
        if (extra.launcher !== "node") await writeFile(path.join(home, "WIRE.exe"), "");
        if (extra.testBuild) {
            await mkdir(path.join(home, "lib"), { recursive: true });
            await writeFile(path.join(home, "lib", "update-launch.mjs"), "");
            await writeFile(path.join(home, "background.mjs"), "");
            if (extra.launcher !== "node") await writeFile(path.join(home, "managed.mjs"), "");
        }
        return home;
    }
    const old = await add("old", {}, 100);
    await writeFile(path.join(old, "owner"), "recent");
    await add("original", { installed: false }, 90);
    const locate = () => locateWire({ appData, wsl: false, env: {}, exec: async () => ({ stdout: "" }) });
    const launches = [];
    const start = options => createLauncher({ appData, locate, listening: async () => false, wsl: async () => false,
        findInstaller: () => assert.fail("must not migrate a test host"), relink: async () => [],
        launch: async command => { launches.push(command); },
        findWire: async () => ({ origin: "http://127.0.0.1:4321", build: "c".repeat(40) }), ...options }).ensure();
    return { add, data, locate, launches, start };
}

test("panel and agent prefer the latest managed test registration even after an older host ran and the release changed", async t => {
    const { add, data, locate, launches, start } = await installation(t);
    await add("earlier", { testBuild: { ...testBuild, slot: "00000000-2222-4333-8444-555555555555" } }, 200);
    const home = await add("selected", { testBuild }, 300);
    assert.equal((await locate()).home, home);
    const selected = await findWindowsHost({ port: 4321, appData: data });
    assert.equal(selected.home, home);
    assert.equal(selected.fallback, null);
    assert.equal((await start()).stage, "ready");
    assert.deepEqual(launches, ['"C:\\Local\\WIRE\\WindowsHost\\selected\\WIRE.exe" start-quiet']);
});

for (const nodeOnly of [true, false]) test(`the managed Node launcher stays beside its binding (${nodeOnly ? "Node only" : "Windows refused the executable"})`, async t => {
    const { add, start, launches } = await installation(t);
    await add("enrolled", { testBuild, ...(nodeOnly && { launcher: "node" }) }, 200);
    const result = await start({ launch: async command => {
        launches.push(command);
        if (command.includes("WIRE.exe")) throw new Error("Windows refused");
    } });
    assert.equal(result.stage, "ready");
    const dir = "C:\\Local\\WIRE\\WindowsHost\\enrolled";
    assert.deepEqual(launches, [...(nodeOnly ? [] : [`"${dir}\\WIRE.exe" start-quiet`]), `"C:\\Node\\node.exe" "${dir}\\background.mjs" "${dir}"`]);
});

test("a managed refusal never retries the old host or moves Stop back", async t => {
    const { add, start, launches } = await installation(t);
    const home = await add("enrolled", { testBuild }, 200);
    const result = await start({ launch: async command => {
        launches.push(command);
        const error = path.join(home, "last-error.txt");
        await writeFile(error, "No settled installed release was found. Nothing was started.");
        const after = new Date(Date.now() + 1000);
        await utimes(error, after, after);
    }, findWire: async () => null, timeoutMs: 1500, relink: () => assert.fail("moved Stop") });
    assert.equal(result.stage, "failed");
    assert.match(result.message, /No settled installed release/);
    assert.deepEqual(launches, ['"C:\\Local\\WIRE\\WindowsHost\\enrolled\\WIRE.exe" start-quiet']);
});

test("missing test files and withdrawn bindings never start an older launcher", async t => {
    const { add, locate, start, launches } = await installation(t);
    const home = await add("enrolled", { testBuild }, 200);
    const selected = await locate();
    await rm(path.join(home, "background.mjs"));
    assert.equal((await start()).stage, "failed");
    await rm(path.join(home, "binding.json"));
    assert.equal((await start({ locate: async () => selected })).stage, "failed");
    assert.equal((await start()).stage, "failed", "an orphaned test launcher must not downgrade");
    assert.deepEqual(launches, []);
});

test("an independent WSL setup still wins when an orphan makes Windows startup ambiguous", async t => {
    const { add, locate, data, start, launches } = await installation(t);
    const home = await add("orphan", { testBuild }, 200);
    await rm(path.join(home, "binding.json"));
    const marker = path.join(data.local, "WIRE", "wsl-setup.json");
    await writeFile(marker, JSON.stringify({ port: 4322, copilot: true }));
    const later = new Date(Date.now() + 10000);
    await utimes(marker, later, later);
    assert.deepEqual(await locate(), { source: "wsl", port: 4322, origin: "http://127.0.0.1:4322" });
    await utimes(marker, 1, 1);
    assert.equal((await start()).stage, "failed", "no silent switch to an older WSL record or Windows host");
    assert.deepEqual(launches, []);
});

test("a broken port on another installation and store does not suppress a healthy Windows choice", async t => {
    const { add, locate, data, start, launches } = await installation(t);
    const home = await add("selected", { testBuild }, 250);
    await add("foreign", { testBuild, port: null, root: "C:\\Other\\root", store: "C:\\Other\\data" }, 300);
    assert.equal((await locate()).home, home);
    assert.equal((await findWindowsHost({ port: 4321, appData: data })).home, home);
    assert.equal((await start()).stage, "ready");
    await add("shared", { testBuild, port: null, root: "C:\\Other\\root", store: "C:\\LOCAL\\STORE" }, 350);
    assert.equal((await start()).stage, "failed", "a different root cannot prove the store is unrelated");
    assert.ok((await findWindowsHost({ port: 4321, appData: data, home })).problem);
    assert.equal(launches.length, 1);
});

test("invalid and equally recent test registrations cannot be skipped for another host", async t => {
    const { add, start, launches } = await installation(t);
    await add("earlier", { testBuild }, 200);
    await add("broken", { testBuild: { ...testBuild, stamp: "short" } }, 300);
    assert.equal((await start()).stage, "failed", "invalid newest stamp");
    await add("bad-node", { testBuild, node: "relative-node.exe" }, 350);
    assert.equal((await start()).stage, "failed", "invalid executable path");
    await add("first", { testBuild }, 400);
    await add("second", { testBuild: { ...testBuild, slot: "22222222-2222-4333-8444-555555555555" } }, 400);
    assert.equal((await start()).stage, "failed", "no unique newest binding");
    assert.deepEqual(launches, []);
});

test("a responding port is not the registered test host and promoted releases keep the same verified owner", async t => {
    const { add, data, locate } = await installation(t);
    const home = await add("enrolled", { testBuild }, 200);
    let owned = false;
    const wire = { origin: "http://127.0.0.1:4321", build: "c".repeat(40) };
    const find = createFindWire({ where: locate, appData: async () => data, probe: async () => wire,
        running: async host => { assert.equal(host.home, home); return owned; } });
    assert.equal(await find(), null);
    owned = true;
    assert.deepEqual(await find(), wire);
});

test("only the current test executable can take both original and installed shortcuts", async t => {
    const { add, data } = await installation(t);
    const previous = await findWindowsHost({ port: 4321, appData: data });
    await add("foreign", { store: "C:\\Elsewhere" }, 150);
    await add("dev", { developmentMain: true }, 160);
    const home = await add("selected", { testBuild }, 200);
    const host = await findWindowsHost({ port: 4321, home, appData: data });
    const jobs = [];
    const move = (target = host, stopFor = null) => relinkToInstalled(target, { appData: data, folders: [], stopFor, exec: async (_file, _args, options) => {
        jobs.push(JSON.parse(options.env.WIRE_RELINK));
        return { stdout: "" };
    } });
    assert.equal(await move(previous), null, "a stale release repair cannot move Start or Stop back");
    assert.equal(await move(previous, previous.fallback), null, "a stale fallback repair cannot move Stop back");
    await move();
    const exe = name => `C:\\Local\\WIRE\\WindowsHost\\${name}\\WIRE.exe`;
    assert.deepEqual(jobs[0].from.sort(), [exe("old"), exe("original")]);
    assert.equal(jobs[0].to, exe("selected"));
    assert.equal(jobs[0].stopOnly, false);
    await add("next", { testBuild: { ...testBuild, slot: "22222222-2222-4333-8444-555555555555" } }, 400);
    assert.equal(await move(), null);
    assert.equal(jobs.length, 1, "stale relink did nothing");
    await move(await findWindowsHost({ port: 4321, appData: data }));
    assert.deepEqual(jobs[1].from.sort(), [exe("old"), exe("original"), exe("selected")]);
    assert.equal(jobs[1].to, exe("next"));
});
