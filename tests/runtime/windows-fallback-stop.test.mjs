import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, rm, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { createLauncher, findWindowsHost, relinkToInstalled } from "../../plugin/com.github.copilot/extensions/wire/wire-launcher.mjs";

async function hosts(t) {
    const root = await mkdtemp(path.join(os.tmpdir(), "wire-stop-"));
    t.after(() => rm(root, { recursive: true, force: true }));
    const appData = { windows: root, local: root };
    const port = 4123;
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
    function launcher(relink, home) {
        return createLauncher({ port, appData: async () => appData, listening: async () => false, relink, warn: text => warnings.push(text),
            locate: async () => ({ port, source: "windows", home }),
            findWire: async () => launches.length === 2 ? { origin: `http://127.0.0.1:${port}` } : null,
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

test("only a serving fallback takes Stop, and the next installed start gets it back", { skip: process.platform !== "win32" }, async t => {
    const { root, appData, port, add, installed, launcher, launches, warnings } = await hosts(t);
    const original = await add("original"), other = await add("other", { store: path.join(root, "other") });
    const links = [[installed, ""], [installed, "stop"], [installed, "start-quiet"], [other, "stop"]];
    // Exercise the actual shortcut script with a private generation and in-memory links, never the Windows shell.
    let ready = false, owned = true;
    const exec = async (file, args, options) => {
        const script = `
            $ErrorActionPreference = 'Stop'
            $links = @{}
            function Get-ChildItem { $links.Keys | ForEach-Object { [pscustomobject]@{ FullName = $_ } } }
            function New-Object {
                $shell = [pscustomobject]@{}
                $shell | Add-Member ScriptMethod CreateShortcut { param($name) $links[$name] }
                $shell
            }
            foreach ($item in ($env:TEST_LINKS | ConvertFrom-Json)) {
                $item | Add-Member ScriptMethod Save { "SAVED: $($this.Name) $($this.TargetPath)" }
                $links[$item.Name] = $item
            }
            $generation = [guid]::NewGuid().ToString('N')
            [IO.File]::WriteAllText($env:TEST_OWNER, $generation)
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
            ...options, env: { ...options.env, TEST_OWNER: path.join(path.dirname(original), "owner"),
                TEST_READY: ready ? "yes" : "no", TEST_OWNED: owned ? "yes" : "no",
                TEST_LINKS: JSON.stringify(links.map(([TargetPath, Arguments], i) => ({ Name: `link${i}`, TargetPath, Arguments, WorkingDirectory: "", IconLocation: "" }))) },
        });
        for (const [, index, target] of result.stdout.matchAll(/^SAVED: link(\d+) (.+)$/gm)) links[index][0] = target;
        return result;
    };
    const relink = (host, stopFor) => relinkToInstalled(host, { appData, stopFor, folders: [{ path: root, depth: 0 }], exec });
    const unconfirmed = await launcher(relink).ensure();
    assert.equal(unconfirmed.stage, "ready");
    assert.match(unconfirmed.message, /couldn't verify that Stop WIRE/);
    assert.deepEqual(warnings, [unconfirmed.message]);
    assert.equal(links[1][0], installed);
    ready = true;
    owned = false;
    launches.length = 0;
    assert.equal((await launcher(relink).ensure()).message, unconfirmed.message);
    assert.equal(links[1][0], installed, "a ready signal without the owning writer cannot redirect Stop");
    owned = true;
    launches.length = 0;
    assert.equal((await launcher(relink).ensure()).stage, "ready");
    assert.equal(warnings.length, 2);
    assert.deepEqual(links.map(([exe]) => exe), [installed, original, installed, other]);
    await relink(await findWindowsHost({ port, appData }));
    assert.deepEqual(links.map(([exe]) => exe), [installed, installed, installed, other]);
});
