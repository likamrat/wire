import test from "node:test";
import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, realpath, rm, stat, symlink, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { chromium, expect } from "@playwright/test";

const exec = promisify(execFile), project = fileURLToPath(new URL("../../", import.meta.url));
test("the GUI Windows host keeps a managed release after its caller leaves and stops only its own writer", {
    skip: process.platform !== "win32", timeout: 95000,
}, async t => {
    const base = await realpath(await mkdtemp(path.join(tmpdir(), "wire-gui-")));
    const root = path.join(base, "installed WIRE"), store = path.join(base, "invented store");
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => /^(SystemRoot|WINDIR|ComSpec|PATHEXT|SystemDrive)$/i.test(k)));
    // CLI discovery in the real renderer may only see the fixture's unavailable WSL command.
    const bin = path.join(base, "bin"); await mkdir(bin);
    env.PATH = bin + ";" + process.env.PATH;
    Object.assign(env, { HOME: base, USERPROFILE: base, LOCALAPPDATA: base, APPDATA: base, TEMP: base, TMP: base,
        COPILOT_HOME: path.join(base, "empty-source"), GH_CONFIG_DIR: path.join(base, "empty-account"), GIT_CONFIG_NOSYSTEM: "1",
        PSModuleAnalysisCachePath: path.join(base, "powershell-module-cache"),
        GIT_CONFIG_GLOBAL: path.join(base, "empty-config"), GIT_ALLOW_PROTOCOL: "file", GIT_TERMINAL_PROMPT: "0" });
    const run = async (exe, args, cwd = root) => (await exec(exe, args, { cwd, env, windowsHide: true, timeout: 45000 })).stdout.trim();
    let exe, started = false, finishObserver;
    t.after(async () => {
        try { if (started) await run(exe, ["stop"]); }
        finally { if (finishObserver) await finishObserver(); }
        await rm(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    });
    await mkdir(root); await mkdir(store);
    const marker = path.join(base, "fixture-discovery");
    const helper = path.join(bin, "EmptyDistributions.cs");
    await writeFile(helper, `using System; using System.IO; class EmptyDistributions {
        static int Main(string[] args) {
            if (String.Join(" ",args)!="-l --running -q") return 2;
            File.WriteAllText(Path.Combine(Environment.GetEnvironmentVariable("TEMP"),"fixture-discovery"),"empty"); return 0;
        } }`);
    await run(path.join(process.env.SystemRoot, "Microsoft.NET", process.arch === "ia32" ? "Framework" : "Framework64", "v4.0.30319", "csc.exe"),
        ["/nologo", "/target:exe", `/out:${path.join(bin, "wsl.exe")}`, helper]);
    const revision = process.env.WIRE_WINDOWS_HOST_BASE || await run("git", ["rev-parse", "HEAD"], project);
    assert.match(revision, /^[a-f0-9]{40}$/);
    await run("git", ["init", "-qb", "main"]);
    await run("git", ["fetch", "--quiet", "--no-tags", project, revision]);
    await run("git", ["merge", "--ff-only", revision]);
    await run("git", ["remote", "add", "origin", "https://github.com/likamrat/wire.git"]);
    await symlink(path.join(project, "node_modules"), path.join(root, "node_modules"), "junction");
    await run(process.execPath, [path.join(root, "node_modules", "vite", "bin", "vite.js"), "build"]);
    const initial = createServer(); initial.listen(0, "127.0.0.1"); await once(initial, "listening");
    const { port } = initial.address(); await new Promise(resolve => initial.close(resolve));
    assert.notEqual(port, 4000);
    const origin = `http://127.0.0.1:${port}`, powershell = path.join(process.env.SystemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
    exe = await run(process.execPath, [path.join(project, "scripts", "windows-host", "install.mjs"), "--installation", root, "--data-dir", store, "--port", String(port)]);
    env.WIRE_TEST_GUI = exe;
    const stopFile = path.join(base, "end-observation");
    const observer = spawn(powershell, ["-NoProfile", "-NonInteractive", "-File", path.join(project, "tests", "release", "windows-host-presentation.ps1"), stopFile],
        { cwd: base, env, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    const observed = once(observer, "close"); let output = "", observerError = "";
    observer.stdout.on("data", bytes => { output += bytes; });
    observer.stderr.on("data", bytes => { observerError += bytes; });
    finishObserver = async () => {
        await writeFile(stopFile, ""); const [code] = await observed;
        assert.equal(code, 0, observerError);
        assert.equal(output.trim().split(/\r?\n/).at(-1), "0,0", "A terminal was shown or activated during this interval; a quiet result is not established");
    };
    for (let i = 0; !output.includes("armed"); i++) {
        assert.ok(i < 100 && observer.exitCode === null, observerError || "Window-event observation did not arm");
        await delay(50);
    }
    const app = async (route, input, cap) => {
        const res = await fetch(origin + route, { signal: AbortSignal.timeout(2000), ...(input && { method: "POST", body: JSON.stringify(input),
            headers: { Origin: origin, "Content-Type": "application/json", "X-Board-Capability": cap } }) });
        if (!res.ok) {
            const failure = await res.json();
            assert.fail(`${route}: ${res.status}: ${failure.code ?? ""} ${failure.error ?? ""}`);
        }
        return route === "/" ? res.text() : res.json();
    };
    const optional = async work => {
        try { return await work; } catch (error) { if (error.code !== "ENOENT") throw error; return null; }
    };
    const boot = async () => {
        const host = path.dirname(exe);
        const previous = await optional(readFile(path.join(host, "owner"), "utf8"));
        // ShellExecute is the same GUI entry as a shortcut. This caller exits before the assertions.
        const pid = Number(await run(powershell, ["-NoProfile", "-NonInteractive", "-Command",
            "$i=New-Object Diagnostics.ProcessStartInfo; $i.FileName=$env:WIRE_TEST_GUI; $i.UseShellExecute=$true; [Diagnostics.Process]::Start($i).Id"]));
        assert.ok(pid > 0); started = true;
        try {
            // Writer health is visible before the launcher has verified the bundle and store.
            await run(powershell, ["-NoProfile", "-NonInteractive", "-File", path.join(project, "tests", "release", "windows-host-readiness.ps1"),
                "-OwnerPid", String(pid), "-HostDirectory", host, "-DeadlineMs", String(Date.now() + 12000),
                ...(previous ? ["-PreviousGeneration", previous] : [])]);
        } catch (error) {
            const exists = async file => Boolean(await optional(stat(file)));
            const journal = path.join(root, ".git", "wire-updates");
            const [installation, child, collector, session, refusal] = await Promise.all([
                exists(path.join(journal, "installation.sqlite")), exists(path.join(journal, "child.sqlite")),
                exists(path.join(store, "collector.lock")), exists(path.join(store, "microsoft-session", "collector.lock")),
                optional(readFile(path.join(host, "last-error.txt"), "utf8")),
            ]);
            let health;
            try { health = (await app("/health")).build ?? "unmanaged"; }
            catch (e) { health = e.cause?.code ?? e.message; }
            t.diagnostic(`Host startup: ${JSON.stringify({ installation, child, collector, session, health, refusal })}`);
            throw error;
        }
        assert.equal((await app("/health")).build, revision);
        const capability = JSON.parse((await app("/")).match(/id="wireBootstrap"[^>]*>([^<]+)<\/script>/)[1]).capability;
        const status = await app("/api/app-update", { action: "status" }, capability);
        assert.equal(status.supported, true); assert.equal(status.installed, revision);
        const lease = async file => JSON.parse(await readFile(path.join(store, file), "utf8")).pid;
        const writer = await lease("collector.lock"); assert.equal(await lease("microsoft-session/collector.lock"), writer);
        await run(powershell, ["-NoProfile", "-NonInteractive", "-File", path.join(project, "tests", "release", "windows-host-console.ps1"),
            "-OwnerPid", String(pid), "-WriterPid", String(writer)]);
        return { capability, id: (await app("/health")).runtimeId, status };
    };
    const first = await boot();
    await run(exe, []); // An already-running shortcut does not take over.
    await app("/api/app-update", { action: "preferences", enabled: false }, first.capability);
    const browser = await chromium.launch({ channel: "msedge", headless: true });
    try {
        const page = await browser.newPage({ serviceWorkers: "block" });
        await page.route(url => !["about:", "data:", "blob:"].includes(url.protocol) && url.origin !== origin, route => route.abort());
        await page.goto(origin + "/settings");
        await expect(page.getByRole("button", { name: "Check for updates", exact: true })).toBeEnabled();
    } finally { await browser.close(); }
    assert.equal(await readFile(marker, "utf8"), "empty", "Source detection must use only the disposable helper");
    await app("/api/app-update/release-panel", {}, first.capability);
    assert.equal((await app("/health")).runtimeId, first.id);
    await run(exe, ["stop"]); started = false;
    await assert.rejects(app("/health"), e => ["ECONNREFUSED", "ECONNRESET", "UND_ERR_SOCKET"].includes(e.cause?.code));
    for (const file of ["collector.lock", "microsoft-session/collector.lock"]) await assert.rejects(readFile(path.join(store, file)), { code: "ENOENT" });
    const reopened = await boot(); assert.notEqual(reopened.id, first.id); assert.equal(reopened.status.automatic, false);
    await run(exe, ["stop"]); started = false;
    await finishObserver(); finishObserver = null;
    t.diagnostic(`Managed release ${revision.slice(0, 12)}: no console window on the GUI, launcher or writer; zero console/Terminal show or foreground events across cold start, Edge Settings, clean stop and restart.`);
});
