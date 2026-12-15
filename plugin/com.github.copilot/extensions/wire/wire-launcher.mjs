// Starts the user's existing WIRE through its Windows host (WIRE.exe), the same
// single-owner launcher as the Start WIRE shortcut. The host is started through
// Windows Management Instrumentation so it doesn't belong to Copilot's process tree
// and keeps running after Copilot quits. Nothing else is started, and an uncertain
// start is never repeated automatically.
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { lstat, open, readdir, readFile, rm, stat } from "node:fs/promises";
import net from "node:net";
import path from "node:path";
import { promisify } from "node:util";
import { isWsl } from "./wire-transport.mjs";
import { probeWire, wireOrigin } from "./wire-runtime.mjs";

const run = promisify(execFile);
const POWERSHELL = ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command"];

// Windows' local app data, as a Windows path and as a path this process can read.
export async function localAppData({ wsl = isWsl(), env = process.env, exec = run } = {}) {
    if (!wsl) return env.LOCALAPPDATA ? { windows: env.LOCALAPPDATA, local: env.LOCALAPPDATA } : null;
    try {
        const { stdout } = await exec("cmd.exe", ["/d", "/c", "echo %LOCALAPPDATA%"], { windowsHide: true });
        const windows = stdout.trim();
        if (!/^[A-Za-z]:\\/.test(windows)) return null;
        const { stdout: local } = await exec("wslpath", ["-u", windows]);
        return { windows, local: local.trim() };
    } catch {
        return null;
    }
}

function sameInstallation(a, b) {
    const same = (x, y) => typeof x === "string" && typeof y === "string" && path.win32.isAbsolute(x) && x.toLowerCase() === y.toLowerCase();
    return !a.developmentMain && !b.developmentMain && a.port === b.port && same(a.root, b.root) && same(a.store, b.store);
}

// Registration time, not the last use of an old launcher, orders successive test enrollments.
// Only the managed launcher can authorize the slot or its promoted release against the journal.
export async function windowsBindings(appData) {
    if (!appData) return [];
    const base = path.join(appData.local, "WIRE", "WindowsHost"), records = [], broken = [];
    for (const name of await readdir(base).catch(() => [])) {
        if (name.startsWith("install-")) continue;
        const home = path.join(base, name), file = path.join(home, "binding.json");
        let binding, test = existsSync(path.join(home, "lib", "update-launch.mjs")) || existsSync(path.join(home, "background.mjs"));
        try {
            binding = JSON.parse(await readFile(file, "utf8"));
            test ||= Boolean(binding && Object.hasOwn(binding, "testBuild"));
            if (!Number.isInteger(binding?.port) || binding.port < 1 || binding.port > 65535) {
                if (test) broken.push(binding);
                continue;
            }
            const registered = (await stat(file)).mtimeMs;
            const used = (await stat(path.join(home, "owner")).catch(() => null))?.mtimeMs ?? registered;
            records.push({ name, home, binding, registered, used, test });
        } catch {
            if (test) broken.push(binding);
        }
    }
    // An orphan with no identity can belong to any Windows store. Keep the normal
    // location ranking, but never start a candidate it might have superseded.
    if (broken.length) {
        if (!records.some(row => !row.binding.developmentMain)) return [{ problem: invalidTest }];
        for (const row of records) {
            if (broken.some(other => !independentInstallation(row.binding, other))) row.problem = invalidTest;
        }
    }
    return records;
}

const invalidTest = "WIRE couldn't verify the test installation's Windows launcher. Check its registration before trying again. No older launcher was started.";
const validHash = value => typeof value === "string" && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(value);
const windowsPath = value => typeof value === "string" && /^[a-z]:\\[^"<>|?*:\x00-\x1f]+$/i.test(value) && path.win32.normalize(value) === value;

function independentInstallation(a, b) {
    return ["root", "store"].every(key => windowsPath(a[key]) && windowsPath(b?.[key])
        && path.win32.relative(a[key], b[key]) !== "");
}

export function testRegistration(records, selected) {
    if (selected.problem) return { problem: selected.problem };
    const candidates = records.filter(row => row.test && row.binding.port === selected.binding.port);
    if (candidates.some(row => !windowsPath(row.binding.root) || !windowsPath(row.binding.store))) return { problem: invalidTest };
    const tests = candidates.filter(row => row === selected || sameInstallation(row.binding, selected.binding))
        .sort((a, b) => b.registered - a.registered);
    if (!tests.length) return null;
    const [latest, other] = tests;
    return other?.registered === latest.registered || !validTestBinding(latest.binding) ? { problem: invalidTest } : latest;
}

function validTestBinding(b) {
    const test = b.testBuild;
    if (b.installed !== true || b.developmentMain || !test
        || typeof test.version !== "string" || !/^\d+\.\d+\.\d+-test\.[1-9]\d*$/.test(test.version)
        || !validHash(test.stamp) || !validHash(test.commit) || typeof test.slot !== "string"
        || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(test.slot)
        || ![b.root, b.store, b.git, b.node].every(windowsPath) || path.win32.basename(b.git).toLowerCase() !== "git.exe"
        || path.win32.basename(b.node).toLowerCase() !== "node.exe" || b.copilot !== undefined && typeof b.copilot !== "boolean"
        || b.launcher !== undefined && b.launcher !== "node" || b.launcher !== "node" && b.quietStart !== true) return false;
    return true;
}

// Test enrollment wins within one installation, even when its executable is blocked. Never
// substitute the original download's background.mjs for a missing test host file.
export async function findWindowsHost({ port, appData, wsl = isWsl(), home: located, testSlot, installation }) {
    const all = await windowsBindings(appData);
    let records = all.filter(row => row.binding?.port === port && (!installation ||
        typeof row.binding.root === "string" && row.binding.root.toLowerCase() === installation.toLowerCase()));
    if (!records.length && all.some(row => row.problem)) return { problem: invalidTest };
    if (records.some(row => row.problem)) {
        const selected = records.find(row => row.home === located);
        if (!selected || selected.problem) return { problem: invalidTest };
        records = records.filter(row => !row.problem && sameInstallation(row.binding, selected.binding));
    }
    const hasTest = records.some(row => row.test);
    if (hasTest || testSlot) {
        const selected = located ? records.find(row => row.home === located) : records.find(row => row.test);
        if (!selected || !located && records.some(row => row.test && !sameInstallation(row.binding, selected.binding))) return { problem: invalidTest };
        const registration = testRegistration(records, selected);
        if (registration?.problem || testSlot && (registration?.home !== located || registration.binding.testBuild.slot !== testSlot)) return { problem: invalidTest };
        if (registration) {
            const { home, binding, name, used } = registration;
            const files = ["binding.json", "background.mjs", path.join("lib", "update-launch.mjs")];
            if (binding.launcher !== "node") files.push("WIRE.exe", "managed.mjs");
            for (const dir of [home, path.join(home, "lib")]) if (!await lstat(dir).then(item => item.isDirectory(), () => false)) return { problem: invalidTest };
            for (const file of files) if (!await lstat(path.join(home, file)).then(item => item.isFile(), () => false)) return { problem: invalidTest };
            const dir = `${appData.windows}\\WIRE\\WindowsHost\\${name}`;
            const exe = binding.launcher === "node" ? null : `"${dir}\\WIRE.exe"`;
            return { home, binding, used, installed: true, store: binding.store, exe, quiet: exe && `${exe} start-quiet`,
                background: `"${binding.node}" "${dir}\\background.mjs" "${dir}"`, legacy: null, fallback: null, notice: binding.fallback ?? null };
        }
    }
    if (!appData) return null;
    // binding.json holds Windows paths; read them here only when this process can resolve them.
    const readable = windows => {
        const prefix = appData.windows.toLowerCase() + "\\";
        if (windows.toLowerCase().startsWith(prefix)) return path.join(appData.local, ...windows.slice(prefix.length).split("\\"));
        return wsl ? null : windows;
    };
    const hosts = [];
    for (const { name, home, binding, used, test } of records) {
        if (test || located && hasTest && home !== located) continue;
        try {
            const hostDir = `${appData.windows}\\WIRE\\WindowsHost\\${name}`;
            const exe = binding.launcher !== "node" && existsSync(path.join(home, "WIRE.exe")) ? `"${hostDir}\\WIRE.exe"` : null;
            const script = typeof binding.root === "string" ? `${binding.root}\\scripts\\windows-host\\background.mjs` : null;
            const local = script && readable(script);
            const background = !binding.developmentMain && typeof binding.node === "string" && local && existsSync(local)
                ? `"${binding.node}" "${script}" "${hostDir}"` : null;
            // The plugin never runs plain WIRE.exe: a refused start there shows a desktop dialog. It uses WIRE.exe's quiet
            // start when the host has one, else the host's hidden Node.js launcher; both record a refusal in last-error.txt only.
            const quiet = exe && binding.quietStart === true ? `${exe} start-quiet` : null;
            // A host from an older WIRE (v0.2.15 and before) has neither: it starts the way its Start WIRE menu entry does.
            // That WIRE.exe shows a refusal as a dialog and records it in last-error.txt, which the start below reads.
            const legacy = exe && !quiet && !background ? exe : null;
            if (!quiet && !background && !legacy) continue;
            hosts.push({ home, exe, quiet, background, legacy, notice: exe ? null : binding.fallback ?? null, store: binding.store, used,
                binding, installed: binding.installed === true });
        } catch {}
    }
    // A host that starts through the installed release's launcher comes first; the plugin only makes one when that
    // launcher is newer than the installation's own (releaseInstaller below). A port alone never identifies its fallback.
    hosts.sort((a, b) => b.installed - a.installed || b.used - a.used);
    const [chosen] = hosts;
    if (!chosen) return null;
    const originals = chosen.installed ? hosts.filter(other => other.binding.installed === false && sameInstallation(chosen.binding, other.binding)) : [];
    return { ...chosen, fallback: originals.length === 1 ? originals[0] : null };
}

// WIRE reopens on its own after a restart or crash since v0.2.16, but only through a launcher that has that check. A host
// starts the launcher of the installation's original download, and WIRE's updates replace WIRE, not that launcher, so an
// installation first set up before v0.2.16 still refuses after every restart. Returns the newest installed update's
// install.mjs when the installation's own launcher lacks the check and an installed update has it, otherwise null.
export async function releaseInstaller(binding, { list = readdir, read = readFile, info = stat } = {}) {
    if (binding?.installed || binding?.developmentMain || typeof binding?.root !== "string") return null;
    const recovers = async root => (await read(path.join(root, "lib", "update-launch-state.mjs"), "utf8").catch(() => "")).includes("export function interruptedChild(");
    if (await recovers(binding.root)) return null;
    const updates = path.join(binding.root, ".git", "wire-updates");
    let newest = null;
    for (const name of await list(updates).catch(() => [])) {
        if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(name)) continue;
        const slot = path.join(updates, name), installer = path.join(slot, "scripts", "windows-host", "install.mjs");
        if (!await recovers(slot) || !await info(installer).then(found => found.isFile(), () => false)) continue;
        const made = (await info(slot)).mtimeMs;
        if (!newest || made > newest.made) newest = { installer, made };
    }
    return newest?.installer ?? null;
}

// Registers the host again with the installed release's own installer, starting through that release's launcher
// (--start-installed). Same installation, data folder, port, Git and Node.js; the old host is kept as the fallback.
export async function upgradeHost(binding, installer, { exec = run } = {}) {
    const { stdout } = await exec(binding.node, [installer, "--installation", binding.root, "--data-dir", binding.store, "--port", String(binding.port),
        "--git", binding.git, "--start-installed", ...(binding.copilot ? ["--copilot"] : [])], { windowsHide: true, timeout: 180000 });
    return stdout.trim().split(/\r?\n/).at(-1);
}

// The installed release's launcher refused before starting anything: there's no settled installed release to start.
const RELEASE_LAUNCHER_REFUSED = /No settled installed release|does not support starting its own launcher|requires the original clean official main installation|did not confirm a clean stop/i;

// A release host replaces the original launcher. A test host also supersedes previous installed and test hosts.
// Never move entries for a development host, another installation, data folder or port.
async function replacedHosts(host, appData) {
    const base = path.join(appData.local, "WIRE", "WindowsHost"), own = path.basename(host.home);
    const replaced = [];
    for (const name of await readdir(base).catch(() => [])) {
        if (name === own || name.startsWith("install-")) continue;
        try {
            const binding = JSON.parse(await readFile(path.join(base, name, "binding.json"), "utf8"));
            if ((binding.installed && !host.binding.testBuild) || !sameInstallation(binding, host.binding)) continue;
            replaced.push(`${appData.windows}\\WIRE\\WindowsHost\\${name}\\WIRE.exe`);
        } catch {}
    }
    return replaced;
}

const shortcutFolders = () => [{ path: process.env.APPDATA ? path.join(process.env.APPDATA, "Microsoft", "Windows", "Start Menu", "Programs") : null, depth: 2 },
    { desktop: true, depth: 0 }];
const unverifiedEntries = { verified: false, message: "WIRE couldn't verify both Start WIRE and Stop WIRE shortcuts. Check the Windows launcher before using either shortcut." };

function shortcutInventory(lines, host) {
    if (!lines.includes("WIRE-INVENTORY-COMPLETE")) return unverifiedEntries;
    const missing = ["start", "stop"].filter(verb => !lines.includes(`WIRE-VERIFIED: ${verb}`));
    if (!missing.length) return { verified: true, ...(host && { host }), start: true, stop: true };
    const what = missing.length === 2 ? "Start WIRE and Stop WIRE shortcuts are" : `${missing[0] === "start" ? "Start" : "Stop"} WIRE shortcut is`;
    return { verified: false, missing, message: `The ${what} missing for this installation. If you need shortcuts, ask the person who set up WIRE to restore them.` };
}

// Before enrollment no host need be running. Keep this read separate from the shortcut writer.
const INVENTORY = `$ErrorActionPreference = 'Stop'
$job = $env:WIRE_INVENTORY | ConvertFrom-Json
$shell = New-Object -ComObject WScript.Shell
foreach ($folder in $job.folders) {
    $place = if ($folder.desktop) { [Environment]::GetFolderPath('Desktop') } else { $folder.path }
    if (!$place -or !(Test-Path -LiteralPath $place)) { throw 'Shortcut location unavailable.' }
    foreach ($file in Get-ChildItem -LiteralPath $place -Filter *.lnk -File -Recurse -Depth $folder.depth -ErrorAction Stop) {
        $s = $shell.CreateShortcut($file.FullName)
        if (!(Test-Path -LiteralPath $file.FullName -PathType Leaf)) { throw 'Shortcut changed during verification.' }
        if ($job.targets -inotcontains $s.TargetPath) { continue }
        $verb = ([string]$s.Arguments).Trim()
        if (!$verb) { "WIRE-VERIFIED: start" }
        if ($verb -ceq 'stop') { "WIRE-VERIFIED: stop" }
    }
}
"WIRE-INVENTORY-COMPLETE"`;

export async function verifyTestShortcuts(binding, { appData, folders = shortcutFolders(), exec = run } = {}) {
    if (process.platform !== "win32" || !windowsPath(binding?.root) || !windowsPath(binding.store) || binding.developmentMain
        || !Number.isInteger(binding.port) || binding.port < 1 || binding.port > 65535 || !folders?.length) return unverifiedEntries;
    if (appData === undefined) appData = await localAppData();
    if (!windowsPath(appData?.windows) || !windowsPath(appData.local)) return unverifiedEntries;
    const base = path.join(appData.local, "WIRE", "WindowsHost"), targets = [];
    try {
        for (const entry of await readdir(base, { withFileTypes: true })) {
            const name = entry.name;
            if (name.startsWith("install-") || entry.isFile()) continue;
            const home = path.join(base, name), file = path.join(home, "binding.json");
            if (!entry.isDirectory() || !(await lstat(file)).isFile()) return unverifiedEntries;
            const registered = JSON.parse(await readFile(file, "utf8"));
            if (!windowsPath(registered?.store)) return unverifiedEntries;
            if (path.win32.relative(registered.store, binding.store)) continue;
            if (!windowsPath(registered.root) || path.win32.relative(registered.root, binding.root) || registered.port !== binding.port)
                return { verified: false, message: "Another WIRE installation or port uses the same data folder. Check the Windows launcher registrations before enrolling this installation." };
            if (registered.developmentMain || registered.launcher === "node") continue;
            if (registered.launcher !== undefined || typeof registered.installed !== "boolean"
                || Object.hasOwn(registered, "testBuild") && !validTestBinding(registered)) return unverifiedEntries;
            if (!(await lstat(path.join(home, "WIRE.exe"))).isFile()) return unverifiedEntries;
            targets.push(path.win32.join(appData.windows, "WIRE", "WindowsHost", name, "WIRE.exe"));
        }
    } catch (error) {
        if (error instanceof SyntaxError || error.code !== undefined) return unverifiedEntries;
        throw error;
    }
    if (!targets.length) return unverifiedEntries;
    let result;
    try {
        result = await exec("powershell.exe", [...POWERSHELL, INVENTORY], { windowsHide: true, timeout: 60000,
            env: { ...process.env, WIRE_INVENTORY: JSON.stringify({ targets, folders }) } });
    } catch { return unverifiedEntries; }
    return typeof result?.stdout === "string" ? shortcutInventory(result.stdout.split(/\r?\n/)) : unverifiedEntries;
}

// Rewrites every shortcut to a replaced host's WIRE.exe so it starts this host's instead, keeping its name, place, arguments
// (none to start, stop to stop) and description. Looks wherever people open WIRE outside Copilot: the Start menu, with
// setup's WIRE folder and the Startup folder, and the desktop, where WIRE's own instructions suggest making them by hand.
const RELINK = `$ErrorActionPreference = 'Stop'
$job = $env:WIRE_RELINK | ConvertFrom-Json
function Assert-WireReady {
    $owner = Join-Path (Split-Path $job.to) 'owner'
    # The GUI holds its generation file open for writing with FileShare.Read.
    try {
        [IO.File]::Open($owner, 'Open', 'Read', 'Read').Dispose()
        throw 'WIRE no longer owns this launcher.'
    } catch [IO.IOException] {
        if (($_.Exception.GetBaseException().HResult -band 65535) -ne 32) { throw }
    }
    $file = [IO.File]::Open($owner, 'Open', 'Read', 'ReadWrite')
    $reader = [IO.StreamReader]::new($file)
    try { $id = $reader.ReadToEnd() } finally { $reader.Dispose() }
    if ($id -cnotmatch '^[0-9a-f]{32}$') { throw 'Unknown WIRE owner.' }
    if ($generation -and $id -cne $generation) { throw 'WIRE owner changed.' }
    $ready = [Threading.EventWaitHandle]::OpenExisting("Local\\WIRE-$id-ready", [Security.AccessControl.EventWaitHandleRights]::Synchronize)
    try { if (!$ready.WaitOne(2000)) { throw 'WIRE owner not ready.' } } finally { $ready.Dispose() }
    $script:generation = $id
}
$generation = $null
$verify = $job.stopOnly -or $job.enrolled
if ($verify) { Assert-WireReady }
$shell = New-Object -ComObject WScript.Shell
$onError = if ($job.enrolled) { 'Stop' } else { 'SilentlyContinue' }
if ($job.enrolled -and !$job.folders) { throw 'Shortcut locations unavailable.' }
foreach ($folder in $job.folders) {
    $place = if ($folder.desktop) { [Environment]::GetFolderPath('Desktop') } else { $folder.path }
    if (-not $place -or -not (Test-Path -LiteralPath $place)) {
        if ($job.enrolled) { throw 'Shortcut location unavailable.' }
        continue
    }
    foreach ($file in Get-ChildItem -LiteralPath $place -Filter *.lnk -File -Recurse -Depth $folder.depth -ErrorAction $onError) {
        try {
            $s = $shell.CreateShortcut($file.FullName)
            $argsText = ([string]$s.Arguments).Trim()
            if ($job.enrolled) {
                if ($argsText -cnotin @('', 'stop')) { continue }
                $verb = if ($argsText) { 'stop' } else { 'start' }
                if ($s.TargetPath -ieq $job.to) {
                    if (!(Test-Path -LiteralPath $file.FullName -PathType Leaf)) { throw 'Shortcut changed during verification.' }
                    "WIRE-VERIFIED: $verb"
                    continue
                }
            }
            if ($job.stopOnly -and $argsText -ceq 'stop' -and $s.TargetPath -ieq $job.to) {
                if (Test-Path -LiteralPath $file.FullName -PathType Leaf) { "WIRE-STOP-VERIFIED" }
                continue
            }
            $old = @($job.from) | Where-Object { $_ -ieq $s.TargetPath } | Select-Object -First 1
            if (-not $old) { continue }
            if ($job.stopOnly -and $argsText -cne 'stop') { continue }
            if ($verify) { Assert-WireReady }
            $s.TargetPath = $job.to
            if ($s.WorkingDirectory -ieq (Split-Path $old)) { $s.WorkingDirectory = Split-Path $job.to }
            if ($s.IconLocation.StartsWith("$old,", [StringComparison]::OrdinalIgnoreCase)) { $s.IconLocation = $job.to + $s.IconLocation.Substring($old.Length) }
            if ($verify -and !(Test-Path -LiteralPath $file.FullName -PathType Leaf)) {
                if ($job.enrolled) { throw 'Shortcut changed during verification.' }
                continue
            }
            $s.Save()
            if ($verify) {
                $saved = $shell.CreateShortcut($file.FullName)
                if ($saved.TargetPath -ine $job.to -or ([string]$saved.Arguments).Trim() -cne $argsText) { throw 'Shortcut was not updated.' }
                if ($job.enrolled) { "WIRE-VERIFIED: $verb" }
            }
            "WIRE-RELINKED: $($file.FullName)"
        } catch { "WIRE-RELINK-FAILED: $($file.FullName): $($_.Exception.Message)" }
    }
}
if ($job.enrolled) { Assert-WireReady; "WIRE-INVENTORY-COMPLETE" }`;

// Points every Start menu and desktop entry for the hosts an installed-launcher host replaced at that host, so after a
// restart each of them starts the installed release through the launcher that reopens it. Returns the entries changed ([]
// when there's nothing to change), or null when another chat is changing them now: one writer at a time. A repair that was
// tried and failed, wholly or for some entries, throws ENTRIES_NOT_MOVED with the entries it did change.
// stopFor reverses only Stop entries after this installed launcher refused and the original took over.
// A verified existing target returns { alreadyCorrect: true }; an empty list alone confirms nothing.
export const ENTRIES_NOT_MOVED = "WIRE_ENTRIES_NOT_MOVED";
export const STOP_WARNING = "The Stop WIRE shortcut in Windows might not stop the WIRE instance you’re using. Before uninstalling WIRE, check that it has stopped.";
export async function relinkToInstalled(host, { appData, folders = null, exec = run, lockMs = 120000, stopFor = null } = {}) {
    if (!host?.installed || !host.exe || host.binding?.developmentMain || isWsl() || !appData) return stopFor ? null : [];
    const exe = target => `${appData.windows}\\WIRE\\WindowsHost\\${path.basename(target.home)}\\WIRE.exe`;
    const from = stopFor ? [exe(host)] : await replacedHosts(host, appData);
    const enrolled = Boolean(host.binding?.testBuild);
    if (stopFor && enrolled) return null;
    if (!from.length && !enrolled) return [];
    const failed = (cause, changed = []) => Object.assign(new Error("Some of WIRE's Start menu or desktop entries weren't moved.", { cause }),
        { code: ENTRIES_NOT_MOVED, changed });
    const lock = path.join(appData.local, "WIRE", "entries.lock");
    let held;
    try { held = await open(lock, "wx"); }
    catch (error) {
        if (error.code !== "EEXIST") throw failed(error);
        // A lock left by a chat that ended without removing it stops nobody for long.
        if (Date.now() - (await stat(lock)).mtimeMs < lockMs) return null;
        await rm(lock, { force: true });
        try { held = await open(lock, "wx"); } catch (again) { if (again.code === "EEXIST") return null; throw failed(again); }
    }
    try {
        // Enrollment can change while a previous start waits for the shortcut lock.
        const current = await findWindowsHost({ port: host.binding.port, home: host.home, testSlot: host.binding.testBuild?.slot, appData });
        if (current?.problem || !enrolled && current?.binding.testBuild) return null;
        if (enrolled && (!current?.exe || !sameInstallation(current.binding, host.binding)
            || current.binding.testBuild.commit !== host.binding.testBuild.commit || current.binding.testBuild.stamp !== host.binding.testBuild.stamp)) return null;
        if (stopFor && (current?.home !== host.home || !current.exe || current.fallback?.home !== stopFor.home
            || !sameInstallation(current.binding, host.binding) || !(current.fallback.quiet || current.fallback.legacy))) return null;
        const job = { from, to: exe(stopFor ?? host), folders: folders ?? shortcutFolders(), stopOnly: Boolean(stopFor), enrolled };
        let stdout;
        try { ({ stdout } = await exec("powershell.exe", [...POWERSHELL, RELINK],
            { windowsHide: true, timeout: 60000, env: { ...process.env, WIRE_RELINK: JSON.stringify(job) } })); }
        catch (error) { throw failed(error); }
        const lines = stdout.split(/\r?\n/);
        const changed = lines.filter(line => line.startsWith("WIRE-RELINKED: ")).map(line => line.slice(15).trim());
        if (lines.some(line => line.startsWith("WIRE-RELINK-FAILED: "))) throw failed(null, changed);
        if (enrolled) return shortcutInventory(lines, job.to);
        if (stopFor && !changed.length && lines.includes("WIRE-STOP-VERIFIED")) return { alreadyCorrect: true };
        return changed;
    } finally {
        await held.close();
        await rm(lock, { force: true });
    }
}

// True while a host holds its owner file: WIRE is starting, running or stopping.
export async function hostOwned(home) {
    let handle;
    try {
        handle = await open(path.join(home, "owner"), "r+");
        return false;
    } catch (error) {
        return ["EBUSY", "EPERM", "EACCES"].includes(error.code);
    } finally {
        await handle?.close();
    }
}

// True while this host's WIRE is starting, running or stopping: WIRE.exe holds its owner file, and the hidden Node.js
// launcher (background.mjs) holds its pipe.
export async function hostRunning(host, { pipeMs = 500 } = {}) {
    if (host.exe && await hostOwned(host.home)) return true;
    if (!host.background) return false;
    return new Promise(resolve => {
        const socket = net.connect(`\\\\.\\pipe\\WIRE-host-${path.basename(host.home)}`);
        const done = found => { socket.destroy(); resolve(found); };
        socket.setTimeout(pipeMs, () => done(false));
        socket.once("connect", () => done(true));
        socket.once("error", () => done(false));
    });
}

async function lastError(home, since) {
    try {
        const file = path.join(home, "last-error.txt");
        if ((await stat(file)).mtimeMs < since) return null;
        return (await readFile(file, "utf8")).trim().slice(0, 1024) || null;
    } catch {
        return null;
    }
}

// WIRE's own start refusals, in words the user can act on. The recorded text stays available as detail.
// Next steps name only what the user can do: Try again in the WIRE panel, or Start WIRE from the Start menu.
const PLAIN_START_FAILURES = [
    [/previous WIRE child has not confirmed a clean close|did not confirm a clean stop/i,
        "WIRE stopped unexpectedly last time (for example when the computer restarted), and it can't confirm its data is safe to reopen yet. {retry}"],
    [/already has a launcher|launcher is starting or running|another launcher/i,
        "Another copy of WIRE is already starting or running on this computer. Wait a moment, then open WIRE again."],
    [/original process is still present|PID was reused|exit could not be verified/i,
        "WIRE can't tell whether its last session has fully closed. Wait a minute, then {retry-lower}"],
    [/unresolved|saved-file result/i,
        "WIRE has an unfinished operation from its last session, so it won't reopen on its own. {retry-semi} if it happens again, open WIRE in your browser to finish it."],
    [/data folder is in use|EBUSY|EPERM/i,
        "WIRE's data folder is in use by another program. Close it, then {retry-lower}"],
];
export function plainStartFailure(recorded) {
    const text = String(recorded ?? "").trim();
    // WIRE from v0.2.16 words its refusals for people already ("WIRE stopped unexpectedly…"), with its own next step.
    if (/^WIRE\b/.test(text)) return { message: text };
    const plain = PLAIN_START_FAILURES.find(([pattern]) => pattern.test(text))?.[1];
    return plain ? { message: plain, detail: text } : { message: text || "WIRE didn't start, and it didn't record why. {retry}" };
}

// The next step where the user is: Try again in the WIRE panel, or asking again in a chat.
export function withNextStep(message, { panel = true } = {}) {
    const [retry, lower, semi] = panel ? ["Choose Try again in the WIRE panel.", "choose Try again in the WIRE panel.", "Choose Try again in the WIRE panel;"]
        : ["Ask again in a moment, or open WIRE from the Start menu.", "ask again.", "Ask again in a moment;"];
    return String(message ?? "").replaceAll("{retry}", retry).replaceAll("{retry-lower}", lower).replaceAll("{retry-semi}", semi);
}

// One plain line for a tool when WIRE couldn't start, then WIRE's recorded reason when it had one.
export function startFailure(result, { panel = false } = {}) {
    const message = withNextStep(result?.message ?? "WIRE didn't start, and it didn't record why. {retry}", { panel });
    return result?.detail ? `${message} (WIRE's recorded reason: ${result.detail})` : message;
}

// Starts one command line through WMI so it isn't part of Copilot's process tree. A hidden start is
// detached from any console, so a console program like node.exe shows no window or taskbar entry.
export async function launchDetached(commandLine, { exec = run, hidden = false } = {}) {
    const command = commandLine.replaceAll("'", "''");
    const startup = hidden ? "; ProcessStartupInformation = (New-CimInstance -ClassName Win32_ProcessStartup -ClientOnly -Property @{ ShowWindow = [uint16]0; CreateFlags = [uint32]8 })" : "";
    const { stdout } = await exec("powershell.exe",
        [...POWERSHELL, `$r = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = '${command}'${startup} }; "$($r.ReturnValue) $($r.ProcessId)"`],
        { windowsHide: true, timeout: 30000 });
    const [code] = stdout.trim().split(/\s+/).map(Number);
    if (code !== 0) throw Object.assign(new Error(`Windows refused to start WIRE (code ${code}).`), { windowsCode: code });
}

// True when something accepts connections on the port. A WIRE busy with another request can miss the health check while
// still accepting connections; starting another WIRE then only fails on the taken port, so the launcher waits for it instead.
export function portListening(port, { host = "127.0.0.1", timeoutMs = 1000 } = {}) {
    return new Promise(resolve => {
        const socket = net.connect({ port, host });
        const done = value => { socket.destroy(); resolve(value); };
        socket.setTimeout(timeoutMs, () => done(false));
        socket.once("connect", () => done(true));
        socket.once("error", () => done(false));
    });
}

/**
 * Tracks one start per plugin process. stage: idle | starting | waiting | ready | failed | missing.
 * WIRE.exe itself refuses a second launcher, so concurrent sessions can't start two.
 */
// WIRE set up in WSL by the plugin, started by the script setup left there, refreshed first so a WIRE set up by an
// older plugin starts the same way. The script answers only once WIRE's health check does (ready), Node.js stopped
// first (failed, with the reason from WIRE's start log), or WIRE is still starting after the script's minute.
export const WSL_START = 'f="$HOME/.local/share/WIRE/wire-wsl.sh"; if [ -f "$HOME/.local/share/WIRE/copilot-wsl.json" ]; then printf "%s" "$1" > "$f"; fi; bash "$f" start';
export async function startWsl({ exec = run, platform = process.platform, script = readFile(new URL("./wsl-setup.sh", import.meta.url), "utf8") } = {}) {
    const text = (await script).replaceAll("\r\n", "\n");
    const [file, args] = platform === "win32" ? ["wsl.exe", ["-e", "bash", "-lc", WSL_START, "wire", text]] : ["bash", ["-lc", WSL_START, "wire", text]];
    try {
        const { stdout } = await exec(file, args, { windowsHide: true, timeout: 90000 });
        return /^WIRE-START: ready$/m.test(stdout) ? { stage: "ready" } : { stage: "starting" };
    } catch (error) {
        const reason = `${error.stderr ?? ""}\n${error.stdout ?? ""}`.match(/^WIRE-START-ERROR: (.+)$/m)?.[1]?.trim();
        return { stage: "failed", reason: reason ?? (error.killed ? "WSL didn't answer within 90 seconds."
            : `wsl.exe stopped before WIRE started (${String(error.stderr || error.message).trim().split(/\r?\n/).at(-1).slice(0, 200)}).`) };
    }
}

// A WSL start that failed, in one plain line. WIRE's own refusal keeps its words and next step; anything else gets Try
// again, then setting WIRE up again, with the start log's reason as detail.
export function wslStartFailure(reason) {
    const text = String(reason ?? "").trim();
    const logged = /^WIRE didn't start in WSL: (.*)\. Its log is (\S+)\.$/.exec(text);
    if (!logged) return /^WIRE\b/.test(text) ? { message: text } : { message: "WIRE didn't start in WSL. {retry-semi} if it happens again, set WIRE up again in WSL.", detail: text };
    if (/^WIRE\b/.test(logged[1])) return plainStartFailure(logged[1]);
    return { message: "WIRE didn't start in WSL. {retry-semi} if it happens again, set WIRE up again in WSL.", detail: `${logged[1]}; full log: ${logged[2]} in WSL` };
}
// Written beside WIRE's Windows records when WSL setup finishes, so finding that WIRE never starts WSL.
export const WSL_MARKER = "wsl-setup.json";

// True when `wsl --list --verbose` shows the default distribution running. Listing never starts one.
export function defaultDistroRunning(listing) {
    return String(listing).replaceAll("\0", "").split(/\r?\n/).some(line => /^\s*\*\s+\S.*\s+Running\s+\d+\s*$/i.test(line));
}

export async function wslSetUp({ exec = run, appData = () => localAppData(), exists = existsSync } = {}) {
    const data = await appData().catch(() => null);
    if (data && exists(path.join(data.local, "WIRE", WSL_MARKER))) return true;
    // A WSL setup from before the marker: look only inside a default distribution that's already running.
    let listing;
    try {
        ({ stdout: listing } = await exec("wsl.exe", ["--list", "--verbose"], { windowsHide: true, timeout: 15000, env: { ...process.env, WSL_UTF8: "1" } }));
    } catch {
        return false;
    }
    if (!defaultDistroRunning(listing)) return false;
    try {
        await exec("wsl.exe", ["-e", "bash", "-lc", 'test -f "$HOME/.local/share/WIRE/copilot-wsl.json"'], { windowsHide: true, timeout: 30000 });
        return true;
    } catch {
        return false;
    }
}

// True when this Windows computer has WSL with at least one distribution, read without starting one. Inside WSL, always.
export async function wslInstalled({ exec = run, wsl = isWsl(), platform = process.platform } = {}) {
    if (wsl) return true;
    if (platform !== "win32") return false;
    try {
        const { stdout } = await exec("wsl.exe", ["--list", "--quiet"], { windowsHide: true, timeout: 15000, env: { ...process.env, WSL_UTF8: "1" } });
        return String(stdout).replaceAll("\0", "").trim().length > 0;
    } catch {
        return false;
    }
}

export const portTaken = port => `Another program is using port ${port}, so WIRE can't start there. Close that program, then open WIRE again.`;
export const portIncompatible = port => `The WIRE on port ${port} is a version this plugin can't read. Update WIRE (Settings > General > Update and restart) and the plugin (run copilot plugin update wire@wire), then open WIRE again.`;

// Finds the user's WIRE (wire-runtime.mjs). A WIRE busy with another request can miss the quick health check while it still
// holds its port, so it gets 20 seconds more to answer before anything calls it missing or starts another. Not when this
// computer's WIRE for that port isn't running at all: the port is another program's then, and each wait would only delay
// saying so.
export function createFindWire({ where, fetchImpl, appData = () => localAppData(), listening = portListening, probe = probeWire, running = hostRunning }) {
    return async () => {
        const { origin, port, source, home, testSlot, problem } = await where();
        if (problem) return null;
        if (testSlot) {
            const host = await findWindowsHost({ port, home, testSlot, appData: await appData() });
            if (!host?.binding || !await running(host)) return null;
        }
        const quick = await probe(origin, { fetchImpl });
        if (quick || !await listening(port)) return quick ?? null;
        if (source !== "wsl") {
            const own = await findWindowsHost({ port, appData: await appData() }).catch(() => null);
            if (own && !await running(own)) return null;
        }
        return probe(origin, { fetchImpl, timeoutMs: 20000 });
    };
}

// WIRE running through an installed-launcher host on this port: the Start menu and desktop entries for the host it replaced
// follow it. The plugin calls this when it finds WIRE running, and every WIRE release's first start under its launcher
// (scripts/start.mjs) does too, so the entries are right straight after Update and restart, with no chat.
export async function followRunningHost({ port, installation, appData = () => localAppData(), owned = hostOwned,
    relink = (host, data) => relinkToInstalled(host, { appData: data }) }) {
    if (isWsl()) return null;
    const data = await appData();
    const host = await findWindowsHost({ port, appData: data, installation });
    if (host?.problem) return unverifiedEntries;
    if (host?.binding.testBuild) {
        if (!host.exe || !await owned(host.home)) return unverifiedEntries;
        try {
            const result = await relink(host, data);
            return result?.verified || result?.missing ? result : unverifiedEntries;
        } catch (error) {
            if (error.code !== ENTRIES_NOT_MOVED) throw error;
            return unverifiedEntries;
        }
    }
    if (!host?.installed || !host.exe || !await owned(host.home)) return null;
    return relink(host, data);
}

export function createLauncher({ port: usualPort, findWire, appData = () => localAppData(), launch = launchDetached, now = Date.now, wsl = wslSetUp,
    startInWsl = () => startWsl(), findInstaller = releaseInstaller, upgrade = upgradeHost, relink = null, warn = console.warn,
    locate = async () => ({ port: usualPort, source: "default" }), listening = port => portListening(port),
    identify = async () => ({ kind: "silent" }), pollMs = 750, timeoutMs = 180000, sleep = ms => new Promise(resolve => setTimeout(resolve, ms)) }) {
    let current = null, following = null, stopCheck;
    let status = { stage: "idle" };
    const set = next => { status = { ...next, at: now() }; return status; };
    const relinkHost = relink ?? (async (host, stopFor) => relinkToInstalled(host, { appData: await appData(), stopFor }));
    // Never holds up the start it follows; entries that can't be changed now are tried again next time.
    const follow = host => { void (async () => relinkHost(host))().catch(() => {}); };

    async function attempt() {
        stopCheck = null;
        const began = now();
        // The port the user's WIRE was set up on (wire-locate.mjs), WIRE's usual port when nothing is recorded.
        const { port, source, home, testSlot, problem } = await locate();
        if (problem) return set({ stage: "failed", message: problem });
        const enrolled = testSlot && await findWindowsHost({ port, home, testSlot, appData: await appData() });
        if (enrolled?.problem) return set({ stage: "failed", message: enrolled.problem });
        // A WIRE already on the port, however it was started, is waited for and never started again.
        const running = await listening(port);
        if (running) {
            // Something that answers but isn't WIRE won't become WIRE: say so now instead of waiting 3 minutes.
            const { kind } = await identify(port);
            if (kind === "other") return set({ stage: "failed", reason: "port-taken", message: portTaken(port) });
            if (kind === "incompatible") return set({ stage: "failed", reason: "incompatible", message: portIncompatible(port) });
            // A program that accepts connections on WIRE's port but never answers looks like a WIRE still starting. When
            // this computer's WIRE for the port isn't running at all, it's another program: say so within about 15 seconds.
            if (kind === "silent" && source !== "wsl") {
                const own = await findWindowsHost({ port, appData: await appData() }).catch(() => null);
                // A WIRE started some other way can be busy for a moment, so it gets until 10 seconds after this start
                // began to answer. Each look is one quick health check, never findWire's longer wait.
                if (own && !await hostRunning(own)) {
                    let answer = null;
                    while (!answer && now() - began < 10000) {
                        await sleep(pollMs);
                        const { kind: seen } = await identify(port);
                        if (seen !== "silent") answer = seen;
                        else if (await hostRunning(own)) answer = "starting";
                    }
                    if (!answer || answer === "other") return set({ stage: "failed", reason: "port-taken", message: portTaken(port) });
                    if (answer === "incompatible") return set({ stage: "failed", reason: "incompatible", message: portIncompatible(port) });
                }
            }
        }
        let host = running || source === "wsl" ? null : enrolled || await findWindowsHost({ port, home, appData: await appData() });
        if (host?.problem) return set({ stage: "failed", message: host.problem });
        const inWsl = !running && !host && await wsl();
        if (!running && !host && !inWsl) return set({ stage: "missing" });
        const started = now();
        let notice = host?.notice ?? null, byExe = Boolean(host?.exe), refusedHost;
        if (running || host?.exe && await hostOwned(host.home)) set({ stage: "waiting" });
        else {
            set({ stage: "starting", ...(notice && { message: notice }) });
            // An installation set up before v0.2.16 gets a host that starts its installed release's launcher, so it reopens
            // after a restart. If registering it fails, the old host starts as before.
            const installer = host && !host.binding.testBuild && !isWsl() ? await findInstaller(host.binding).catch(() => null) : null;
            if (installer) {
                try {
                    await upgrade(host.binding, installer);
                    const upgraded = await findWindowsHost({ port, appData: await appData() });
                    if (upgraded?.installed) host = upgraded;
                } catch {}
            }
            // Every start the plugin makes is hidden and can't show a dialog, including WSL's.
            if (!host) {
                const result = await startInWsl();
                if (result.stage === "failed") return set({ stage: "failed", ...wslStartFailure(result.reason) });
            } else try { await launch(host.quiet ?? host.background ?? host.legacy, { hidden: true }); }
            catch (error) {
                if (!host.quiet || !host.background) return set({ stage: "failed", message: error.message });
                // App control can refuse WIRE.exe after it was installed; the host's Node.js launcher needs no new executable.
                byExe = false;
                notice = `Windows refused to start WIRE.exe${error.windowsCode === undefined ? "" : ` (code ${error.windowsCode})`}; an app-control policy usually does this. WIRE starts hidden through Node.js instead and works the same.`;
                try { await launch(host.background, { hidden: true }); }
                catch (second) { return set({ stage: "failed", message: `Windows refused to start WIRE.exe and WIRE's Node.js launcher. ${second.message}` }); }
            }
        }
        set({ stage: "waiting", ...(notice && { message: notice }) });
        while (now() - started < timeoutMs) {
            const wire = await findWire();
            if (wire) {
                // Leave Start on the recovery-capable host. Only Stop follows a verified fallback.
                if (host?.installed && byExe) follow(host);
                if (refusedHost?.exe) {
                    let moved;
                    try { if (wire.origin === wireOrigin(port)) moved = await relinkHost(refusedHost, host); }
                    catch (error) { if (error.code !== ENTRIES_NOT_MOVED) throw error; }
                    if (!moved?.length && !moved?.alreadyCorrect) {
                        stopCheck.runtimeId = wire.runtimeId;
                        warn(STOP_WARNING);
                        return set({ stage: "ready", url: `${wire.origin}/`, message: STOP_WARNING });
                    }
                    stopCheck = null;
                }
                return set({ stage: "ready", url: `${wire.origin}/` });
            }
            const error = host ? await lastError(host.home, started) : null;
            // The installed release's launcher refused before starting anything: start the host it was made from instead.
            if (error && host.installed && !host.binding.testBuild && RELEASE_LAUNCHER_REFUSED.test(error)) {
                if (!host.fallback || home && home !== host.home && home !== host.fallback.home) {
                    const reason = plainStartFailure(error);
                    return set({ stage: "failed", ...reason, message: `${reason.message} WIRE couldn't identify a single matching original Windows launcher to try.` });
                }
                refusedHost = host;
                if (host.exe) stopCheck = { origin: wireOrigin(port) };
                host = host.fallback;
                try { await launch(host.quiet ?? host.background ?? host.legacy, { hidden: true }); }
                catch (second) { return set({ stage: "failed", message: second.message }); }
                continue;
            }
            if (error) return set({ stage: "failed", ...plainStartFailure(error) });
            await sleep(pollMs);
        }
        return set({ stage: "failed", message: "WIRE didn't answer within 3 minutes. It may still be starting. Choose Try again in a moment." });
    }

    return {
        status: () => status,
        // The panel can open as soon as WIRE answers, before shortcut verification finishes.
        stopCheckFor(wire) {
            return stopCheck?.origin === wire.origin && (!stopCheck.runtimeId || stopCheck.runtimeId === wire.runtimeId)
                ? wire.runtimeId : null;
        },
        async stopNotice(runtimeId) {
            const check = stopCheck;
            if (!runtimeId || !check) return null;
            if (current) await current;
            if (check !== stopCheck || check.runtimeId !== runtimeId || status.stage !== "ready") return null;
            const wire = await findWire();
            return check === stopCheck && wire?.runtimeId === runtimeId && wire.origin === check.origin ? status.message : null;
        },
        // Starts WIRE if needed and resolves with the final status. Joins a start already under way.
        ensure() {
            if (!current) current = attempt().finally(() => { current = null; });
            return current;
        },
        // WIRE already running through an installed-launcher host when this plugin starts: the Start menu and desktop entries
        // for the host it replaced follow it now, before a restart needs them. Once per plugin process.
        followRunning() {
            following ??= (async () => {
                const { port, source } = await locate();
                return source === "wsl" ? null : followRunningHost({ port, appData, relink: host => relinkHost(host) });
            })().catch(() => null);
            return following;
        },
    };
}
