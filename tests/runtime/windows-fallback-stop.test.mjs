import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, rm, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { createLauncher, findWindowsHost, followRunningHost, relinkToInstalled, verifyTestShortcuts } from "../../plugin/com.github.copilot/extensions/wire/wire-launcher.mjs";
import { createPanelServer } from "../../plugin/com.github.copilot/extensions/wire/panel.mjs";

async function hosts(t, port = 4123) {
    const root = await mkdtemp(path.join(os.tmpdir(), "wire-stop-"));
    t.after(() => rm(root, { recursive: true, force: true }));
    const appData = { windows: root, local: root };
    async function add(name, fields = {}) {
        const home = path.join(root, "WIRE", "WindowsHost", name);
        await mkdir(home, { recursive: true });
        await writeFile(path.join(home, "binding.json"), JSON.stringify({
            port, root: path.join(root, "installation"), store: path.join(root, "data"), installed: false, ...fields,
        }));
        const exe = path.join(home, "WIRE.exe");
        await writeFile(exe, "");
        return exe;
    }
    const installed = await add("installed", { installed: true, quietStart: true });
    const launches = [], warnings = [];
    function launcher(relink, home, wire = { origin: `http://127.0.0.1:${port}`, runtimeId: "fixture" }) {
        return createLauncher({ port, appData: async () => appData, listening: async () => false, relink, warn: text => warnings.push(text),
            locate: async () => ({ port, source: "windows", home }),
            findWire: async () => launches.length === 2 ? { ...wire } : null,
            launch: async command => {
                launches.push(command);
                if (launches.length !== 1) return;
                const file = path.join(path.dirname(installed), "last-error.txt");
                await writeFile(file, "No settled installed release with existing update preferences was found. Nothing was started.");
                const now = new Date(Date.now() + 1000);
                await utimes(file, now, now);
            } });
    }
    return { root, appData, port, add, installed, launches, launcher, warnings };
}

test("an installed refusal never starts another store, development host or ambiguous original on the same port", async t => {
    const fixture = await hosts(t);
    const unrelated = await fixture.add("other-store", { store: "C:\\other" });
    await fixture.add("other-root", { root: "C:\\other" });
    await fixture.add("development", { developmentMain: true });
    const start = async home => {
        fixture.launches.length = 0;
        const result = await fixture.launcher(() => assert.fail("no shortcut repair"), home).ensure();
        assert.equal(result.stage, "failed");
        assert.match(result.message, /single matching original/);
        assert.equal(fixture.launches.length, 1);
    };
    await start();
    await fixture.add("original");
    await start(path.dirname(unrelated));
    await fixture.add("another-original");
    await start();
});

test("an empty repair result does not confirm Stop and a warning never follows another runtime", async t => {
    const { launcher, add, port } = await hosts(t);
    await add("original");
    const wire = { origin: `http://127.0.0.1:${port}`, runtimeId: "first" };
    const start = launcher(async () => [], undefined, wire);
    const result = await start.ensure();
    assert.equal(result.stage, "ready");
    assert.match(result.message, /Stop WIRE/);
    assert.equal(await start.stopNotice(wire.runtimeId), result.message);
    wire.runtimeId = "replacement";
    assert.equal(await start.stopNotice("first"), null);
    assert.equal(await start.stopNotice("replacement"), null);
});

test("a replacement that opens during verification cannot inherit the previous warning", async t => {
    const { launcher, add, port } = await hosts(t);
    await add("original");
    const wire = { origin: `http://127.0.0.1:${port}`, runtimeId: "original" };
    const pending = Promise.withResolvers(), check = Promise.withResolvers();
    const start = launcher(() => { pending.resolve(); return check.promise; }, undefined, wire);
    const opening = start.ensure();
    await pending.promise;
    const previous = start.stopNotice(start.stopCheckFor(wire));
    wire.runtimeId = "replacement";
    const next = start.stopNotice(start.stopCheckFor(wire));
    check.resolve(null);
    assert.match((await opening).message, /Stop WIRE/);
    assert.deepEqual(await Promise.all([previous, next]), [null, null]);
});

test("the panel opens before Stop verification finishes and only warns for the matching runtime", { timeout: 30000 }, async t => {
    const { chromium, expect } = await import("@playwright/test");
    const { searchFixture } = await import("../search/live-search-fixture.mjs");
    const { runtime } = await searchFixture(t, { reply: false });
    const url = new URL(runtime.url);
    const wire = { origin: url.origin, runtimeId: runtime.runtimeId };
    const { launcher, add } = await hosts(t, Number(url.port));
    await add("original");
    const pending = Promise.withResolvers(), check = Promise.withResolvers();
    t.after(() => check.resolve(null));
    const start = launcher(() => { pending.resolve(); return check.promise; }, undefined, wire);
    const opening = start.ensure();
    await pending.promise;
    const panels = createPanelServer({
        status: async () => ({ stage: "ready" }),
        wireUrl: async () => ({ url: runtime.url, stopRuntime: start.stopCheckFor(wire) }),
        stopNotice: id => start.stopNotice(id),
    });
    t.after(() => panels.close());
    const browser = await chromium.launch(); t.after(() => browser.close());
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, colorScheme: "dark" });
    await page.goto(await panels.panelUrl(null, { ready: false }));
    const content = page.frameLocator("#wire").locator("#analyzeFigures");
    const bar = page.getByRole("status");
    await expect(content).toBeVisible();
    await expect(bar).toBeHidden();
    check.resolve([]);
    await opening;
    await expect(bar).toHaveText("The Stop WIRE shortcut in Windows might not stop the WIRE instance you’re using. Before uninstalling WIRE, check that it has stopped.");
    await expect(bar).toBeInViewport({ ratio: 1 });
    const bounds = await bar.boundingBox();
    assert.ok((await page.locator("#wire").boundingBox()).y >= bounds.y + bounds.height);
    await expect(content).toBeVisible();
    if (process.env.WIRE_AGENT_PROOFS) await page.screenshot({ path: path.join(process.env.WIRE_AGENT_PROOFS, "stop-warning.png") });
    wire.runtimeId = "later-clean-launch";
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.emulateMedia({ colorScheme: "light" });
    await page.reload();
    await expect(content).toBeVisible();
    await expect(page.locator("#stopNotice")).toHaveCount(0);
});

// Exercise the actual shortcut script with a private generation and in-memory links, never the Windows shell.
function shortcutWriter(owner, links, state) {
    return async (file, args, options) => {
        const { ready, owned, removed, denied } = state();
        const script = `
            $ErrorActionPreference = 'Stop'
            $links = @{}
            function Get-ChildItem { $links.Keys | ForEach-Object { [pscustomobject]@{ FullName = $_ } } }
            function Test-Path { param($LiteralPath, $PathType) !$PathType -or $env:TEST_REMOVED -ne 'yes' }
            function New-Object {
                $shell = [pscustomobject]@{}
                $shell | Add-Member ScriptMethod CreateShortcut { param($name) $links[$name] }
                $shell
            }
            foreach ($item in ($env:TEST_LINKS | ConvertFrom-Json)) {
                $item | Add-Member ScriptMethod Save {
                    if ($env:TEST_DENIED -eq 'yes') { throw 'Access denied' }
                    "SAVED: $($this.Name) $($this.TargetPath)"
                }
                $links[$item.Name] = $item
            }
            if ($env:TEST_OWNER) {
                $generation = [guid]::NewGuid().ToString('N')
                [IO.File]::WriteAllText($env:TEST_OWNER, $generation)
            }
            if ($env:TEST_OWNED -eq 'yes') { $claim = [IO.File]::Open($env:TEST_OWNER, 'Open', 'ReadWrite', 'Read') }
            if ($env:TEST_READY -eq 'yes') {
                $signal = [Threading.EventWaitHandle]::new($true, 'ManualReset', "Local\\WIRE-$generation-ready")
            }
            try {
                ${args.at(-1)}
            } finally {
                if ($signal) { $signal.Dispose() }
                if ($claim) { $claim.Dispose() }
            }`;
        const result = await promisify(execFile)(file, ["-NoProfile", "-NonInteractive", "-Command", script], {
            ...options, env: { ...options.env, TEST_OWNER: owner ? path.join(path.dirname(owner), "owner") : "",
                TEST_READY: ready ? "yes" : "no", TEST_OWNED: owned ? "yes" : "no",
                TEST_REMOVED: removed ? "yes" : "no", TEST_DENIED: denied ? "yes" : "no",
                TEST_LINKS: JSON.stringify(links.map(([TargetPath, Arguments], i) => ({ Name: `link${i}`, TargetPath, Arguments, WorkingDirectory: "", IconLocation: "" }))) },
        });
        for (const [, index, target] of result.stdout.matchAll(/^SAVED: link(\d+) (.+)$/gm)) links[index][0] = target;
        return result;
    };
}

test("test enrollment only inventories existing matching Windows shortcuts, before any host is running", { skip: process.platform !== "win32" }, async t => {
    const { root, appData, port, add, installed } = await hosts(t);
    const binding = { port, root: path.join(root, "installation"), store: path.join(root, "data") };
    const original = await add("original"), other = await add("other", { store: path.join(root, "other") });
    const dev = await add("dev", { developmentMain: true });
    const prior = await add("prior", { installed: true, quietStart: true, node: "C:\\Node\\node.exe", git: "C:\\Git\\git.exe",
        testBuild: { version: "1.2.3-test.1", stamp: "a".repeat(40), commit: "b".repeat(40), slot: "11111111-2222-4333-8444-555555555555" } });
    const links = [[original, ""], [installed, "stop"], [dev, ""], [other, "stop"], [installed, "start-quiet"]];
    const exec = shortcutWriter(null, links, () => ({ denied: true }));
    const verify = (run = exec) => verifyTestShortcuts(binding, { appData, folders: [{ path: root, depth: 0 }], exec: run });
    const both = { verified: true, start: true, stop: true };
    assert.deepEqual(await verify(), both, "a Save would be denied");
    links[0][0] = prior;
    assert.deepEqual(await verify(), both, "a prior test registration is eligible");
    links.shift();
    assert.deepEqual((await verify()).missing, ["start"]);
    links.shift();
    assert.deepEqual((await verify()).missing, ["start", "stop"]);
    assert.deepEqual(links, [[dev, ""], [other, "stop"], [installed, "start-quiet"]]);
    const partial = await verify(async () => ({ stdout: "WIRE-VERIFIED: start\n" }));
    assert.equal(partial.verified, false);
    assert.equal(partial.missing, undefined);
    assert.deepEqual(await verify(async () => { throw new Error("inventory unavailable"); }), partial);
    let checked = 0;
    const unexpected = async () => { checked++; return { stdout: "" }; };
    for (const fields of [{ port: port + 1 }, { root: path.join(root, "other") }]) {
        await add("conflicting", { ...fields, store: binding.store.toUpperCase() });
        const conflict = await verify(unexpected);
        assert.equal(conflict.verified, false);
        assert.equal(conflict.missing, undefined);
        assert.match(conflict.message, /same data folder/);
    }
    await writeFile(path.join(root, "WIRE", "WindowsHost", "conflicting", "binding.json"), "{");
    assert.deepEqual(await verify(unexpected), partial);
    assert.equal(checked, 0, "no inventory after a conflicting or unreadable registration");
});

test("a ready enrolled host verifies Start and Stop, including already moved entries, without creating missing links", { skip: process.platform !== "win32" }, async t => {
    const { root, appData, port, add, installed } = await hosts(t);
    const original = await add("original"), other = await add("other", { store: path.join(root, "other") });
    const selected = await add("enrolled", { installed: true, quietStart: true, node: "C:\\Node\\node.exe", git: "C:\\Git\\git.exe",
        testBuild: { version: "1.2.3-test.1", stamp: "a".repeat(40), commit: "b".repeat(40), slot: "11111111-2222-4333-8444-555555555555" } });
    const home = path.dirname(selected);
    await mkdir(path.join(home, "lib"));
    for (const file of ["managed.mjs", "background.mjs", "lib\\update-launch.mjs"]) await writeFile(path.join(home, file), "");
    const links = [[original, ""], [installed, "stop"], [other, "stop"], [installed, "start-main something"]];
    let ready = false, denied = false;
    const exec = shortcutWriter(selected, links, () => ({ owned: true, ready, denied }));
    const follow = () => followRunningHost({ port, installation: path.join(root, "installation"), appData: async () => appData, owned: async dir => dir === home,
        relink: host => relinkToInstalled(host, { appData, folders: [{ path: root, depth: 0 }], exec }) });
    const uncertain = await follow();
    assert.equal(uncertain.verified, false, "no ready generation");
    assert.equal(uncertain.missing, undefined);
    assert.match(uncertain.message, /couldn't verify/);
    assert.deepEqual(links.map(([exe]) => exe), [original, installed, other, installed]);
    ready = true;
    const partial = await followRunningHost({ port, appData: async () => appData, owned: async () => true,
        relink: host => relinkToInstalled(host, { appData, folders: [{ path: root, depth: 0 }],
            exec: async () => ({ stdout: "WIRE-VERIFIED: start\r\n" }) }) });
    assert.deepEqual(partial, uncertain, "incomplete inventory is not a missing Stop");
    const result = { verified: true, host: selected, start: true, stop: true };
    assert.deepEqual(await follow(), result);
    assert.deepEqual(links, [[selected, ""], [selected, "stop"], [other, "stop"], [installed, "start-main something"]]);
    denied = true;
    assert.deepEqual(await follow(), result, "no rewrite needed");
    const [stop] = links.splice(1, 1);
    const noStop = await follow();
    assert.equal(noStop.verified, false);
    assert.deepEqual(noStop.missing, ["stop"]);
    assert.match(noStop.message, /Stop WIRE shortcut is missing/);
    assert.equal(links.length, 3);
    links[0] = stop;
    const noStart = await follow();
    assert.deepEqual(noStart.missing, ["start"]);
    assert.match(noStart.message, /Start WIRE shortcut is missing/);
    links.shift();
    const neither = await follow();
    assert.deepEqual(neither.missing, ["start", "stop"]);
    assert.match(neither.message, /Start WIRE and Stop WIRE shortcuts are missing/);
    assert.deepEqual(links, [[other, "stop"], [installed, "start-main something"]]);
    links.push([original, ""]);
    assert.deepEqual(await follow(), uncertain, "a denied write is not a missing shortcut");
});

test("only a serving fallback takes Stop, and the next installed start gets it back", { skip: process.platform !== "win32" }, async t => {
    const { root, appData, port, add, installed, launcher, launches, warnings } = await hosts(t);
    const original = await add("original"), other = await add("other", { store: path.join(root, "other") });
    const links = [[installed, ""], [installed, "stop"], [installed, "start-quiet"], [other, "stop"]];
    let ready = false, owned = true, removed = false, denied = false;
    const exec = shortcutWriter(original, links, () => ({ ready, owned, removed, denied }));
    const relink = (host, stopFor) => relinkToInstalled(host, { appData, stopFor, folders: [{ path: root, depth: 0 }], exec });
    const unconfirmed = await launcher(relink).ensure();
    assert.equal(unconfirmed.stage, "ready");
    assert.match(unconfirmed.message, /Stop WIRE shortcut in Windows might not stop/);
    assert.deepEqual(warnings, [unconfirmed.message]);
    assert.equal(links[1][0], installed);
    ready = true;
    owned = false;
    launches.length = 0;
    assert.equal((await launcher(relink).ensure()).message, unconfirmed.message);
    assert.equal(links[1][0], installed, "a ready signal without the owning writer cannot redirect Stop");
    owned = true;
    removed = true;
    launches.length = 0;
    assert.equal((await launcher(relink).ensure()).message, unconfirmed.message);
    assert.equal(links[1][0], installed, "never recreate a shortcut removed during the scan");
    removed = false;
    denied = true;
    launches.length = 0;
    assert.equal((await launcher(relink).ensure()).message, unconfirmed.message);
    assert.equal(links[1][0], installed);
    denied = false;
    launches.length = 0;
    assert.equal((await launcher(relink).ensure()).stage, "ready");
    assert.deepEqual(links.map(([exe]) => exe), [installed, original, installed, other]);
    denied = true;
    launches.length = 0;
    assert.equal((await launcher(relink).ensure()).message, undefined, "already correct: no write and no warning");
    assert.equal(warnings.length, 4);
    denied = false;
    await relink(await findWindowsHost({ port, appData }));
    assert.deepEqual(links.map(([exe]) => exe), [installed, installed, installed, other]);
    links.splice(1, 1);
    launches.length = 0;
    assert.equal((await launcher(relink).ensure()).message, unconfirmed.message, "no matching Stop is not verification");
    assert.deepEqual(links.map(([exe]) => exe), [installed, installed, other]);
});
