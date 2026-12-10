// First-time setup on a computer without WIRE, started only by the user's click.
// It installs WIRE the documented way (a clone of the public repository, built with
// Node.js 24) into WIRE's standard folders, then registers WIRE's own launcher.
// Every step refuses rather than overwriting an existing installation or store.
import { execFile, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { localAppData, WSL_MARKER } from "./wire-launcher.mjs";
import { defaultPort } from "./wire-runtime.mjs";

const run = promisify(execFile);
export const WIRE_REPOSITORY = "https://github.com/likamrat/wire.git";
const NODE_MAJOR = 24;

export class SetupError extends Error {}

// Kept beside WIRE's Windows records once the first session has said how to finish setting up.
export const FIRST_RUN_MARKER = "plugin-first-run.json";
export const INSTALL_GUIDE = "https://github.com/likamrat/wire#install-and-run";

// What a WIRE tool says when WIRE isn't set up and it can't set WIRE up itself. canAsk: a CLI that can ask where WIRE runs,
// where a Work IQ question sets WIRE up.
export const notSetUp = (inApp, { canAsk = false } = {}) => inApp
    ? "WIRE isn't set up on this computer yet. Open WIRE from the Canvas picker: it sets WIRE up, which takes a few minutes the first time. Then ask again."
    : canAsk
        ? "WIRE isn't set up on this computer yet. Ask a Work IQ question in the Copilot CLI: you choose where WIRE runs, and it's set up then, which takes a few minutes the first time."
        : `WIRE isn't set up on this computer yet. Set it up from the WIRE canvas in the GitHub Copilot app, or follow Install and start WIRE: ${INSTALL_GUIDE}. Then ask again.`;

// The one-time line in the first session after the plugin is installed. First use sets WIRE up (wire-setup-flow.mjs).
export const firstRun = (inApp, { canAsk = false } = {}) => inApp
    ? "WIRE plugin is ready. Open WIRE from the Canvas picker or ask the WIRE agent: the first time, WIRE is set up on this computer, which takes a few minutes."
    : canAsk
        ? "WIRE plugin is ready. Ask a Work IQ question in the Copilot CLI: the first time, you choose where WIRE runs and it's set up on this computer, which takes a few minutes."
        : `WIRE plugin is ready. WIRE itself runs on your computer: set it up from the WIRE canvas in the GitHub Copilot app, or follow ${INSTALL_GUIDE}.`;

// The panel can set up and start WIRE on Windows and through WSL or Linux. On macOS neither the Windows host
// nor the Linux script runs, so the panel says so instead of offering setup.
export function panelSetupUnavailable(platform = process.platform) {
    return platform === "darwin"
        ? "On macOS this panel can't set up or start WIRE yet. Start WIRE with the start command from WIRE's install prompt, then open WIRE again."
        : null;
}

// npm ends a failure with its log's location; its error code and the line after it say why.
function failureReason(output) {
    const lines = output.trim().split(/\r?\n/).map(line => line.trim()).filter(Boolean);
    const at = lines.findIndex(line => /npm (?:error|ERR!) code E[A-Z0-9_]+$/.test(line));
    if (at >= 0) {
        const [code, why] = lines.slice(at, at + 2).map(line => line.replace(/^.*?npm (?:error|ERR!) (?:code )?/, ""));
        return why ? `npm ${code}: ${why}` : `npm ${code}`;
    }
    return lines.filter(line => !/complete log of this run|^npm (?:error|ERR!)$/.test(line)).at(-1) ?? "";
}

// Raised when the user cancels setup or switches where WIRE runs; never shown as a failure.
export class SetupCancelled extends Error {}
const stopIfCancelled = signal => { if (signal?.aborted) throw new SetupCancelled("Setup was cancelled."); };

// What the panel says when WIRE's Windows launcher couldn't be registered (setup's last step): the step, the installer's
// own reason in plain words and what to do, never its command line. The installer's whole output goes to log().
export function launcherFailure(error, { log = () => {} } = {}) {
    const said = `${error?.stderr ?? ""}`.trim().split(/\r?\n/).map(line => line.trim()).filter(Boolean);
    log([error?.message, ...said].filter(Boolean).join("\n"));
    const last = said.at(-1) ?? "";
    const reason = /^WIRE's Windows launcher wasn't registered: /.test(last) ? last.replace(/^WIRE's Windows launcher wasn't registered: /, "")
        // Installers before v0.2.16 refused a launcher folder Windows held for a moment in these words.
        : /binding was not replaced/i.test(last) ? "Windows didn't let setup put the launcher in place, often while antivirus checks it. Try again in a minute."
        : last && !/^Command failed/i.test(last) ? `${last.slice(0, 200)} Choose Try again.`
        : "the launcher's installer stopped without saying why. Choose Try again.";
    return new SetupError(`WIRE is installed, but its last setup step, registering WIRE's Windows launcher, didn't finish: ${reason} The full error is in setup-error.log in WIRE's setup folder.`);
}

export function commandLine(file, args, { cwd, env, onLine = () => {}, timeoutMs = 20 * 60000, signal } = {}) {
    return new Promise((resolve, reject) => {
        if (signal?.aborted) return reject(new SetupCancelled("Setup was cancelled."));
        const child = spawn(file, args, { cwd, env: { ...process.env, ...env }, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
        let tail = "";
        const timer = setTimeout(() => child.kill(), timeoutMs);
        const cancel = () => child.kill();
        signal?.addEventListener("abort", cancel, { once: true });
        const done = () => { clearTimeout(timer); signal?.removeEventListener("abort", cancel); };
        const read = chunk => { tail = (tail + chunk).slice(-8000); for (const line of String(chunk).split(/\r?\n/)) if (line.trim()) onLine(line.trim()); };
        child.stdout.on("data", read); child.stderr.on("data", read);
        child.on("error", error => { done(); reject(signal?.aborted ? new SetupCancelled("Setup was cancelled.") : error); });
        child.on("exit", code => {
            done();
            if (signal?.aborted) return reject(new SetupCancelled("Setup was cancelled."));
            code === 0 ? resolve() : reject(new SetupError(`${path.basename(file)} exited with ${code}: ${failureReason(tail)}`));
        });
    });
}

async function nodeVersion(file) {
    try {
        const { stdout } = await run(file, ["--version"], { windowsHide: true, timeout: 15000 });
        const major = Number(/^v(\d+)\./.exec(stdout.trim())?.[1]);
        return Number.isInteger(major) ? major : null;
    } catch {
        return null;
    }
}

async function onPath(name, { platform = process.platform } = {}) {
    try {
        const { stdout } = platform === "win32"
            ? await run(path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "where.exe"), [name], { windowsHide: true })
            : await run("sh", ["-c", `command -v ${name}`]);
        return stdout.split(/\r?\n/).map(line => line.trim()).find(Boolean) ?? null;
    } catch {
        return null;
    }
}

// Node.js 24 already on this computer, or the official build downloaded for this user and checked
// against nodejs.org's published SHA-256.
export async function ensureNode({ toolsDir, platform = process.platform, arch = process.arch, fetchImpl = fetch, report = () => {}, useSystem = true, signal } = {}) {
    const system = useSystem ? await onPath(platform === "win32" ? "node.exe" : "node", { platform }) : null;
    if (system && (await nodeVersion(system)) >= NODE_MAJOR) return system;
    // Setup downloads only the Windows and Linux builds it can check and unpack.
    if (!["win32", "linux"].includes(platform)) throw new SetupError(`Setup can't download Node.js for this system. Install Node.js ${NODE_MAJOR} or newer yourself, then try again.`);
    // Managed networks often block nodejs.org; say so and how to continue instead of "fetch failed".
    const download = async url => {
        const instead = `Install Node.js ${NODE_MAJOR} or newer yourself, then try again.`;
        let response;
        try { response = await fetchImpl(url, { signal }); }
        catch (error) { if (signal?.aborted) throw new SetupCancelled("Setup was cancelled."); throw new SetupError(`Couldn't reach nodejs.org to download Node.js ${NODE_MAJOR} (${error.cause?.code ?? error.message}). ${instead}`); }
        if (!response.ok) throw new SetupError(`nodejs.org refused the Node.js ${NODE_MAJOR} download (HTTP ${response.status}). ${instead}`);
        return response;
    };
    const index = await (await download("https://nodejs.org/dist/index.json")).json();
    const release = index.find(item => item.version.startsWith(`v${NODE_MAJOR}.`) && item.lts);
    if (!release) throw new SetupError(`nodejs.org didn't list a Node.js ${NODE_MAJOR} release.`);
    const cpu = arch === "arm64" ? "arm64" : "x64";
    const name = platform === "win32" ? `node-${release.version}-win-${cpu}` : `node-${release.version}-linux-${cpu}`;
    const file = `${name}${platform === "win32" ? ".zip" : ".tar.xz"}`;
    const home = path.join(toolsDir, name);
    const binary = platform === "win32" ? path.join(home, "node.exe") : path.join(home, "bin", "node");
    if (existsSync(binary) && (await nodeVersion(binary)) >= NODE_MAJOR) return binary;
    report("Downloading Node.js");
    const base = `https://nodejs.org/dist/${release.version}/`;
    const sums = await (await download(base + "SHASUMS256.txt")).text();
    const expected = sums.split("\n").map(line => line.trim().split(/\s+/)).find(([, entry]) => entry === file)?.[0];
    if (!/^[a-f0-9]{64}$/.test(expected ?? "")) throw new SetupError("nodejs.org didn't publish a checksum for this download.");
    const response = await download(base + file);
    const bytes = Buffer.from(await response.arrayBuffer());
    if (createHash("sha256").update(bytes).digest("hex") !== expected) throw new SetupError("The Node.js download didn't match its published checksum, so it wasn't used.");
    await mkdir(toolsDir, { recursive: true });
    const archive = path.join(toolsDir, file);
    await writeFile(archive, bytes);
    try {
        await commandLine(platform === "win32" ? path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe") : "tar",
            [platform === "win32" ? "-xf" : "-xJf", archive, "-C", toolsDir]);
    } finally {
        await rm(archive, { force: true });
    }
    if ((await nodeVersion(binary)) < NODE_MAJOR) throw new SetupError("The downloaded Node.js didn't start.");
    return binary;
}

// Git on PATH, else the Git for Windows that the GitHub Copilot app installs for itself.
export async function findGit({ platform = process.platform, localAppData = process.env.LOCALAPPDATA } = {}) {
    const system = await onPath(platform === "win32" ? "git.exe" : "git", { platform });
    if (system) return system;
    if (platform !== "win32" || !localAppData) return null;
    let names = [];
    try { names = await readdir(localAppData); } catch {}
    const bundled = names.filter(name => name.startsWith("github-copilot-git-")).sort().reverse()
        .map(name => path.join(localAppData, name, "cmd", "git.exe")).find(file => existsSync(file));
    return bundled ?? null;
}

export const GIT_RELEASE = "https://api.github.com/repos/git-for-windows/git/releases/latest";
const GIT_UNAVAILABLE = "Setup couldn't download Git, which WIRE needs. Check your connection and choose Try again, or install Git for Windows yourself.";

async function gitVersion(file) {
    try { return (await run(file, ["--version"], { windowsHide: true, timeout: 15000 })).stdout.startsWith("git version "); } catch { return false; }
}

export const GIT_RELEASES = "https://github.com/git-for-windows/git/releases";
const escape = text => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// The latest MinGit for this computer: { name, url, digest }, or null. The checksum must agree in two places: the one GitHub
// computes for the file and the one Git for Windows publishes in its release notes. GitHub's API allows only 60 anonymous
// requests an hour per network address, which a shared office network can use up, so the release's web pages are the fallback.
export async function minGitRelease({ fetchImpl = fetch, signal, arch = process.arch }) {
    const pattern = arch === "arm64" ? "arm64" : "64-bit";
    const pick = (tag, name, digest, published) => /^v[\w.]+$/.test(tag ?? "") && name && /^[a-f0-9]{64}$/.test(digest ?? "") && digest === published
        ? { name, url: `${GIT_RELEASES}/download/${tag}/${name}`, digest } : null;
    try {
        const response = await fetchImpl(GIT_RELEASE, { signal, headers: { Accept: "application/vnd.github+json" } });
        if (response.ok) {
            const release = await response.json();
            const asset = release.assets?.find(item => new RegExp(`^MinGit-[\\d.]+-${pattern}\\.zip$`).test(item.name ?? ""));
            const published = asset && new RegExp(`^\\s*${escape(asset.name)}\\s*\\|\\s*([a-f0-9]{64})\\s*$`, "m").exec(String(release.body ?? ""))?.[1];
            return pick(release.tag_name, asset?.name, /^sha256:([a-f0-9]{64})$/.exec(asset?.digest ?? "")?.[1], published);
        }
    } catch (error) { if (signal?.aborted) throw error; }
    const latest = await fetchImpl(`${GIT_RELEASES}/latest`, { signal });
    if (!latest.ok) return null;
    const tag = /\/releases\/tag\/([^/?#]+)$/.exec(latest.url ?? "")?.[1];
    const notes = await latest.text();
    const row = new RegExp(`(MinGit-[\\d.]+-${pattern}\\.zip)</td>\\s*<td>([a-f0-9]{64})</td>`).exec(notes);
    if (!tag || !row) return null;
    const files = await fetchImpl(`${GIT_RELEASES}/expanded_assets/${tag}`, { signal });
    if (!files.ok) return null;
    const list = await files.text(), at = list.indexOf(row[1]);
    const digest = at < 0 ? null : /sha256:([a-f0-9]{64})/.exec(list.slice(at, at + 3000))?.[1];
    return pick(tag, row[1], digest, row[2]);
}

// Git for WIRE on Windows: the user's own, the Copilot app's, a portable Git setup downloaded before, or else the official
// portable Git for Windows (MinGit) downloaded into WIRE's own folder. A CLI-only computer has no Git, and setting up WIRE
// shouldn't need the user to install it. The download is used only when its SHA-256 matches both the digest GitHub reports
// for the file and the one Git for Windows publishes in its release notes. Says nothing unless it fails.
export async function ensureGit({ localAppData = process.env.LOCALAPPDATA, toolsDir = path.join(localAppData ?? "", "WIRE", "git"), arch = process.arch,
    fetchImpl = fetch, signal, find = findGit, works = gitVersion, tar = path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe") } = {}) {
    const found = await find({ localAppData });
    if (found) return found;
    const kept = (await readdir(toolsDir).catch(() => [])).filter(name => name.startsWith("MinGit-")).sort().reverse()
        .map(name => path.join(toolsDir, name, "cmd", "git.exe"));
    for (const file of kept) if (existsSync(file) && await works(file)) return file;
    const unavailable = () => new SetupError(GIT_UNAVAILABLE);
    let pick;
    try { pick = await minGitRelease({ fetchImpl, signal, arch }); }
    catch (error) { if (signal?.aborted) throw new SetupCancelled("Setup was cancelled."); throw unavailable(); }
    if (!pick) throw unavailable();
    const asset = { name: pick.name, browser_download_url: pick.url }, digest = pick.digest;
    const home = path.join(toolsDir, asset.name.replace(/\.zip$/, "")), staging = `${home}.partial`, archive = path.join(toolsDir, asset.name);
    try {
        const response = await fetchImpl(asset.browser_download_url, { signal });
        if (!response.ok) throw unavailable();
        const bytes = Buffer.from(await response.arrayBuffer());
        if (createHash("sha256").update(bytes).digest("hex") !== digest) throw unavailable();
        await rm(staging, { recursive: true, force: true });
        await mkdir(staging, { recursive: true });
        await writeFile(archive, bytes);
        await commandLine(tar, ["-xf", archive, "-C", staging], { signal });
        const git = path.join(staging, "cmd", "git.exe");
        if (!existsSync(git) || !await works(git)) throw unavailable();
        await rm(home, { recursive: true, force: true });
        await rename(staging, home);
        return path.join(home, "cmd", "git.exe");
    } catch (error) {
        await rm(staging, { recursive: true, force: true }).catch(() => {});
        if (signal?.aborted || error instanceof SetupCancelled) throw new SetupCancelled("Setup was cancelled.");
        throw error instanceof SetupError ? error : unavailable();
    } finally {
        await rm(archive, { force: true }).catch(() => {});
    }
}

function npmCli(node) {
    const dir = path.dirname(node);
    for (const candidate of [path.join(dir, "node_modules", "npm", "bin", "npm-cli.js"), path.join(dir, "..", "lib", "node_modules", "npm", "bin", "npm-cli.js")]) {
        if (existsSync(candidate)) return candidate;
    }
    throw new SetupError("npm wasn't found next to Node.js.");
}

// Can setup reach what it downloads from? Any HTTP answer counts; only a network failure doesn't. Checked before anything
// is downloaded, so an offline computer or a blocking network gets one plain reason instead of a failed clone or build.
export async function checkConnection(sites, { fetchImpl = fetch, timeoutMs = 10000 } = {}) {
    const unreachable = [];
    await Promise.all(sites.map(async ([name, url]) => {
        try { await fetchImpl(url, { method: "HEAD", redirect: "manual", signal: AbortSignal.timeout(timeoutMs) }); }
        catch { unreachable.push(name); }
    }));
    if (!unreachable.length) return;
    unreachable.sort();
    throw new SetupError(`Setup couldn't reach ${unreachable.join(" or ")}, which it downloads WIRE from. Check that this computer is online. `
        + "If your network uses a proxy, set HTTPS_PROXY to it for the Copilot app. Then choose Try again.");
}

// The plugin's own version (plugin.json), so setup installs the WIRE release made with it.
export async function pluginVersion(file = new URL("../../../plugin.json", import.meta.url)) {
    try { return JSON.parse(await readFile(file, "utf8")).version ?? null; } catch { return null; }
}

// Start, Stop and Open entries in the Start menu, for using WIRE outside Copilot. Never stops setup if they can't be made.
export async function addStartMenu({ host, port, folder, exec = run }) {
    if (!host.endsWith("WIRE.exe") || !folder) return false;
    await mkdir(folder, { recursive: true });
    await writeFile(path.join(folder, "Open WIRE.url"), `[InternetShortcut]\r\nURL=http://127.0.0.1:${port}/\r\n`);
    const quote = text => `'${String(text).replaceAll("'", "''")}'`;
    const link = (name, args, description) => `$s = $shell.CreateShortcut(${quote(path.join(folder, `${name}.lnk`))}); $s.TargetPath = ${quote(host)}; `
        + `$s.Arguments = ${quote(args)}; $s.Description = ${quote(description)}; $s.Save();`;
    await exec("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command",
        `$shell = New-Object -ComObject WScript.Shell; ${link("Start WIRE", "", "Starts WIRE in the background.")} ${link("Stop WIRE", "stop", "Stops WIRE.")}`],
        { windowsHide: true, timeout: 30000 });
    return true;
}

const startMenuFolder = () => process.env.APPDATA ? path.join(process.env.APPDATA, "Microsoft", "Windows", "Start Menu", "Programs", "WIRE") : null;
const nonEmpty = async folder => (await readdir(folder).catch(() => [])).length > 0;
// The Windows host folder whose binding uses this data folder, or null.
async function hostFor(base, store) {
    for (const name of await readdir(base).catch(() => [])) {
        if (name.startsWith("install-")) continue;
        try {
            const binding = JSON.parse(await readFile(path.join(base, name, "binding.json"), "utf8"));
            if (typeof binding.store === "string" && path.resolve(binding.store).toLowerCase() === path.resolve(store).toLowerCase()) return path.join(base, name);
        } catch {}
    }
    return null;
}
export const RELEASES = "https://github.com/likamrat/wire/releases/download";

// WIRE's prebuilt files for a release (built screens and production packages), so setup needn't build on this computer.
// Used only when the download matches the release's SHA256SUMS and its wire-bundle.json names the commit checked out
// here, for this platform. Anything else, including no bundle for older releases, returns false and setup builds as before.
export async function usePrebuilt({ installation, tag, git, platform = process.platform, arch = process.arch, fetchImpl = fetch, report = () => {},
    signal, tar = platform === "win32" ? path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe") : "tar" }) {
    if (!tag || (platform === "linux" && arch !== "x64") || !["win32", "linux"].includes(platform)) return false;
    const file = `wire-v${tag}-${platform}-x64.tar.gz`, base = `${RELEASES}/v${tag}/`;
    const archive = path.join(path.dirname(installation), file);
    const clear = () => Promise.all(["dist", "node_modules"].map(dir => rm(path.join(installation, dir), { recursive: true, force: true })));
    try {
        const sums = await fetchImpl(base + "SHA256SUMS", { signal });
        if (!sums.ok) return false;
        const expected = (await sums.text()).split("\n").map(line => /^([a-f0-9]{64}) {2}(\S+)\s*$/.exec(line)).find(match => match?.[2] === file)?.[1];
        if (!expected) return false;
        report("Downloading WIRE");
        const response = await fetchImpl(base + file, { signal });
        if (!response.ok) return false;
        const bytes = Buffer.from(await response.arrayBuffer());
        if (createHash("sha256").update(bytes).digest("hex") !== expected) return false;
        await writeFile(archive, bytes);
        await clear();
        await commandLine(tar, ["-xzf", archive, "-C", installation], { signal });
        const bundle = JSON.parse(await readFile(path.join(installation, "dist", "wire-bundle.json"), "utf8"));
        const { stdout } = await run(git, ["-C", installation, "rev-parse", "HEAD"], { windowsHide: true });
        if (bundle.commit === stdout.trim() && bundle.platform === platform && bundle.arch === "x64") return true;
        await clear();
        return false;
    } catch (error) {
        if (error instanceof SetupCancelled || signal?.aborted) throw new SetupCancelled("Setup was cancelled.");
        await clear().catch(() => {});
        return false;
    } finally {
        await rm(archive, { force: true }).catch(() => {});
    }
}

/**
 * Sets up WIRE on Windows. Paths are WIRE's standards unless a test supplies its own.
 * A download interrupted part-way (Copilot closed or reloaded) is started again from a staging folder,
 * and a build interrupted part-way runs again in the installation, so Try again always continues.
 * Cancelling (signal) stops at once and removes an installation this run created, before anything was registered.
 * Returns { installation, store, host, port, notice, release, prebuilt } once WIRE's Windows host is registered; notice says when
 * app control refused WIRE.exe and WIRE uses its Node.js launcher instead.
 */
export async function setupWindows({ localAppData = process.env.LOCALAPPDATA, port = defaultPort(), repository = WIRE_REPOSITORY,
    report = () => {}, fetchImpl = fetch, version = pluginVersion(), startMenu = startMenuFolder(), shortcuts = addStartMenu, signal, prebuilt = usePrebuilt, ensureGit: gitFor = ensureGit } = {}) {
    if (process.platform !== "win32") throw new SetupError("Windows setup runs on Windows.");
    const base = path.join(localAppData, "WorkIQEvidence");
    const installation = path.join(base, "installation-main"), store = path.join(base, "data"), staging = `${installation}.partial`;
    let created = false, registered = false;
    try {
        report("Checking this computer");
        // A data folder with no installation beside it belongs to a WIRE set up by hand; a second installation mustn't share it.
        if (!existsSync(installation) && await nonEmpty(store)) {
            // An existing Windows host owns this data folder: that's an installed WIRE (one from before the plugin, say)
            // that didn't start, not one set up by hand.
            const owner = await hostFor(path.join(localAppData, "WIRE", "WindowsHost"), store);
            if (owner) {
                throw new SetupError(`WIRE is already installed on this computer, but it didn't start, so setup stopped without changing anything. `
                    + `Start it by running WIRE.exe in ${owner}, then open WIRE again.`);
            }
            throw new SetupError(`WIRE's data folder (${store}) is already in use by a WIRE that was set up by hand. Start that WIRE the way it was set up, `
                + "for example npm start in its folder, then open WIRE again. Nothing was changed.");
        }
        const node = await ensureNode({ toolsDir: path.join(localAppData, "WIRE", "node"), fetchImpl, report, signal });
        const git = await gitFor({ localAppData, fetchImpl, signal });
        const env = { PATH: `${path.dirname(node)};${path.dirname(git)};${process.env.PATH ?? ""}`, NODE_OPTIONS: "" };
        stopIfCancelled(signal);
        report("Checking the connection");
        await checkConnection([["github.com", `${repository.replace(/\.git$/, "")}.git/info/refs?service=git-upload-pack`]], { fetchImpl });
        stopIfCancelled(signal);
        if (existsSync(installation) && !existsSync(path.join(installation, "package.json")) && existsSync(path.join(installation, ".git"))) {
            // A clone an older setup started but didn't finish: kept aside, never deleted, and downloaded again.
            await rename(installation, `${installation}.interrupted-${Date.now()}`);
        }
        const tag = await version;
        if (existsSync(installation)) {
            if (!existsSync(path.join(installation, ".git")) || !existsSync(path.join(installation, "scripts", "windows-host", "install.mjs"))) {
                throw new SetupError(`${installation} already exists and isn't a WIRE installation. Nothing was changed.`);
            }
        } else {
            report("Downloading WIRE");
            await mkdir(base, { recursive: true });
            // Only this setup writes the staging folder, so what an interrupted download left there is started again.
            await rm(staging, { recursive: true, force: true });
            // Line endings exactly as committed: WIRE checks its prebuilt screen files against the source byte for byte.
            await commandLine(git, ["clone", "--quiet", "-c", "core.autocrlf=false", repository, staging], { signal });
            // The release made with this plugin, on main so WIRE's own updates continue from it.
            if (tag) {
                try {
                    const { stdout } = await run(git, ["-C", staging, "rev-parse", "--verify", "--quiet", `refs/tags/v${tag}^{commit}`], { windowsHide: true });
                    await commandLine(git, ["-C", staging, "reset", "--hard", "--quiet", stdout.trim()], { signal });
                } catch (error) { if (error instanceof SetupCancelled) throw error; }
            }
            await rename(staging, installation);
            created = true;
        }
        // The release this installation is on, when it's the plugin's own: prebuilt files exist only for releases.
        let release = null;
        if (tag) {
            try {
                const [{ stdout: head }, { stdout: tagged }] = await Promise.all([run(git, ["-C", installation, "rev-parse", "HEAD"], { windowsHide: true }),
                    run(git, ["-C", installation, "rev-parse", "--verify", "--quiet", `refs/tags/v${tag}^{commit}`], { windowsHide: true })]);
                if (head.trim() === tagged.trim()) release = head.trim();
            } catch {}
        }
        stopIfCancelled(signal);
        const ready = await prebuilt({ installation, tag: release && tag, git, fetchImpl, report, signal });
        if (!ready) {
            // Only a build downloads from npm's registry (the one npm is set to use), so a network that blocks it still gets a release's prebuilt files.
            let registry = "https://registry.npmjs.org/";
            try { registry = (await run(node, [npmCli(node), "config", "get", "registry"], { windowsHide: true, timeout: 30000, env: { ...process.env, ...env } })).stdout.trim() || registry; } catch {}
            await checkConnection([[new URL(registry).host, registry]], { fetchImpl });
            stopIfCancelled(signal);
            report("Building WIRE");
            await commandLine(node, [npmCli(node), "ci", "--no-audit", "--no-fund"], { cwd: installation, env, signal });
            await commandLine(node, [npmCli(node), "run", "build"], { cwd: installation, env, signal });
        }
        stopIfCancelled(signal);
        await mkdir(store, { recursive: true });
        report("Registering WIRE's launcher");
        const installer = path.join(installation, "scripts", "windows-host", "install.mjs");
        // A WIRE that can choose its own port takes the first free one and marks this host as the plugin's (wire-locate.mjs).
        const chooses = (await readFile(installer, "utf8")).includes("copilot: { type: \"boolean\" }");
        registered = true;
        let stdout;
        try {
            ({ stdout } = await run(node, [installer, "--installation", installation, "--data-dir", store,
                "--port", chooses ? "auto" : String(port), ...(chooses ? ["--copilot"] : []), "--git", git], { cwd: installation, windowsHide: true, env: { ...process.env, ...env } }));
        } catch (error) {
            throw launcherFailure(error, { log: text => mkdir(path.join(localAppData, "WIRE", "setup"), { recursive: true })
                .then(() => writeFile(path.join(localAppData, "WIRE", "setup", "setup-error.log"), `${new Date().toISOString()}\n${text}\n`)).catch(() => {}) });
        }
        const lines = stdout.trim().split(/\r?\n/);
        // A move Windows refused before it worked: kept in setup's log with its error code, never shown as a problem.
        const movedNote = lines.find(line => line.startsWith("WIRE-HOST-MOVE: "));
        if (movedNote) await mkdir(path.join(localAppData, "WIRE", "setup"), { recursive: true })
            .then(() => writeFile(path.join(localAppData, "WIRE", "setup", "setup.log"), `${new Date().toISOString()} ${movedNote}\n`, { flag: "a" })).catch(() => {});
        const host = lines.at(-1);
        if (!host?.endsWith("WIRE.exe") && !host?.endsWith("binding.json")) throw new SetupError("WIRE's launcher wasn't registered.");
        const chosen = Number(lines.find(line => line.startsWith("WIRE-PORT: "))?.slice(11));
        const finalPort = Number.isInteger(chosen) && chosen > 0 ? chosen : port;
        if (finalPort !== port) report(`Port ${port} is used by another program, so WIRE will use port ${finalPort}.`);
        // App control refused WIRE.exe; the notice says what was blocked and that WIRE uses Node.js instead.
        const notice = lines.find(line => line.startsWith("WIRE-HOST-NOTICE: "))?.slice(18) ?? null;
        if (notice) report(notice);
        await shortcuts({ host, port: finalPort, folder: startMenu }).catch(() => false);
        return { installation, store, host, port: finalPort, notice, release, prebuilt: ready };
    } catch (error) {
        if (signal?.aborted || error instanceof SetupCancelled) {
            // Switching to WSL or cancelling leaves nothing half-installed that this run made.
            await rm(staging, { recursive: true, force: true }).catch(() => {});
            if (created && !registered) await rm(installation, { recursive: true, force: true }).catch(() => {});
            throw new SetupCancelled("Setup was cancelled.");
        }
        throw error;
    }
}

// Sets up and starts WIRE inside the default WSL distribution with WIRE's standard Linux folders.
// The script mirrors setupWindows (verified Node.js download, clone, build) and stays in WSL so
// WIRE's launcher can start that same WIRE again later.
export const WSL_SCRIPT = "$HOME/.local/share/WIRE/wire-wsl.sh";
export async function setupWsl({ port = "auto", repository = WIRE_REPOSITORY, report = () => {}, exec = commandLine, platform = process.platform,
    windowsAppData = () => localAppData(), version = pluginVersion(), signal, windowsNode = windowsNodeFor, reachable = reachableFromWindows } = {}) {
    if (!["win32", "linux"].includes(platform)) throw new SetupError("WSL setup runs on Windows or Linux.");
    report("Setting up WIRE in WSL");
    // WIRE in WSL reads the Copilot app's history through Node.js on Windows; the same verified download as Windows setup.
    const data = await windowsAppData().catch(() => null);
    const node = platform === "win32" && data ? await windowsNode({ data, report, signal }) : null;
    const script = await readFile(new URL("./wsl-setup.sh", import.meta.url), "utf8");
    const bash = (command, ...args) => platform === "win32" ? ["wsl.exe", ["-e", "bash", "-lc", command, "wire", ...args]] : ["bash", ["-lc", command, "wire", ...args]];
    await exec(...bash(`mkdir -p "$HOME/.local/share/WIRE" && printf '%s' "$1" > "${WSL_SCRIPT}"`, script.replaceAll("\r\n", "\n")), { signal });
    let chosen = Number(port);
    // WIRE_PORT is where a free port is looked for, as on Windows (choose-port.mjs), and the port when WIRE can't choose one.
    await exec(...bash(`WIRE_PORT="$5" bash "${WSL_SCRIPT}" setup "$1" "$2" "$3" "$4"`, repository, String(port), (await version) ?? "", node ? path.dirname(node) : "", String(defaultPort())), {
        signal,
        onLine: line => {
            if (line.startsWith("WIRE-SETUP: ")) report(line.slice(12));
            if (line.startsWith("WIRE-PORT: ")) chosen = Number(line.slice(11));
        },
    });
    if (!Number.isInteger(chosen) || chosen < 1) chosen = defaultPort();
    // The panel shows WIRE from Windows; a WIRE in WSL that Windows can't reach would never open there.
    if (platform === "win32") await reachable({ port: chosen, exec, signal });
    // Lets the plugin find this WIRE later without starting WSL to look (wire-locate.mjs).
    if (data) {
        await mkdir(path.join(data.local, "WIRE"), { recursive: true });
        await writeFile(path.join(data.local, "WIRE", WSL_MARKER), JSON.stringify({ port: chosen, copilot: true }) + "\n");
    }
    return { port: chosen };
}

async function windowsNodeFor({ data, report, signal }) {
    return ensureNode({ toolsDir: path.join(data.local, "WIRE", "node"), platform: "win32", arch: process.arch, report, signal });
}

// WIRE answers from Windows within a minute of starting in WSL, else setup says why the panel can't show it.
export async function reachableFromWindows({ port, exec = commandLine, fetchImpl = fetch, signal, waitMs = 60000, sleep = ms => new Promise(resolve => setTimeout(resolve, ms)) }) {
    const health = `http://127.0.0.1:${port}/health`;
    for (const started = Date.now(); Date.now() - started < waitMs;) {
        stopIfCancelled(signal);
        try { if ((await fetchImpl(health, { signal: AbortSignal.timeout(2000) })).ok) return; } catch {}
        await sleep(1000);
    }
    let insideWsl = false;
    try { await exec("wsl.exe", ["-e", "curl", "-fsS", "--max-time", "5", "-o", "/dev/null", health], { signal }); insideWsl = true; } catch {}
    throw new SetupError(insideWsl
        ? `WIRE is running in WSL, but Windows can't reach it on port ${port}. Turn on localhost forwarding in WSL settings (it's on by default), or set WIRE up on Windows instead.`
        : "WIRE was set up in WSL but didn't start. Choose Try again.");
}
