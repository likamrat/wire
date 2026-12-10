// First-time setup on a computer without WIRE, started only by the user's click.
// It installs WIRE the documented way (a clone of the public repository, built with
// Node.js 24) into WIRE's standard folders, then registers WIRE's own launcher.
// Every step refuses rather than overwriting an existing installation or store.
import { execFile, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { localAppData, WSL_MARKER } from "./wire-launcher.mjs";

const run = promisify(execFile);
export const WIRE_REPOSITORY = "https://github.com/likamrat/wire.git";
const NODE_MAJOR = 24;

export class SetupError extends Error {}

// Kept beside WIRE's Windows records once the first session has said how to finish setting up.
export const FIRST_RUN_MARKER = "plugin-first-run.json";
export const INSTALL_GUIDE = "https://github.com/likamrat/wire#install-and-run";

// What a WIRE tool says when WIRE isn't on this computer. The CLI has no canvas, so it points to the app or the guide.
export const notSetUp = inApp => inApp
    ? "WIRE isn't set up on this computer yet. Open WIRE from the Canvas picker and choose Set up and start WIRE. The first setup takes a few minutes; then ask again."
    : `WIRE isn't set up on this computer yet. Set it up from the WIRE canvas in the GitHub Copilot app, or follow Install and start WIRE: ${INSTALL_GUIDE}. Then ask again.`;

// The one-time line in the first session after the plugin is installed.
export const firstRun = inApp => inApp
    ? "WIRE plugin is ready. Open WIRE from the Canvas picker to finish: if WIRE isn't on this computer yet, it offers to set it up, which takes a few minutes."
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

export function commandLine(file, args, { cwd, env, onLine = () => {}, timeoutMs = 20 * 60000 } = {}) {
    return new Promise((resolve, reject) => {
        const child = spawn(file, args, { cwd, env: { ...process.env, ...env }, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
        let tail = "";
        const timer = setTimeout(() => child.kill(), timeoutMs);
        const read = chunk => { tail = (tail + chunk).slice(-8000); for (const line of String(chunk).split(/\r?\n/)) if (line.trim()) onLine(line.trim()); };
        child.stdout.on("data", read); child.stderr.on("data", read);
        child.on("error", error => { clearTimeout(timer); reject(error); });
        child.on("exit", code => { clearTimeout(timer); code === 0 ? resolve() : reject(new SetupError(`${path.basename(file)} exited with ${code}: ${failureReason(tail)}`)); });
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
export async function ensureNode({ toolsDir, platform = process.platform, arch = process.arch, fetchImpl = fetch, report = () => {}, useSystem = true }) {
    const system = useSystem ? await onPath(platform === "win32" ? "node.exe" : "node", { platform }) : null;
    if (system && (await nodeVersion(system)) >= NODE_MAJOR) return system;
    // Setup downloads only the Windows and Linux builds it can check and unpack.
    if (!["win32", "linux"].includes(platform)) throw new SetupError(`Setup can't download Node.js for this system. Install Node.js ${NODE_MAJOR} or newer yourself, then try again.`);
    // Managed networks often block nodejs.org; say so and how to continue instead of "fetch failed".
    const download = async url => {
        const instead = `Install Node.js ${NODE_MAJOR} or newer yourself, then try again.`;
        let response;
        try { response = await fetchImpl(url); }
        catch (error) { throw new SetupError(`Couldn't reach nodejs.org to download Node.js ${NODE_MAJOR} (${error.cause?.code ?? error.message}). ${instead}`); }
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

function npmCli(node) {
    const dir = path.dirname(node);
    for (const candidate of [path.join(dir, "node_modules", "npm", "bin", "npm-cli.js"), path.join(dir, "..", "lib", "node_modules", "npm", "bin", "npm-cli.js")]) {
        if (existsSync(candidate)) return candidate;
    }
    throw new SetupError("npm wasn't found next to Node.js.");
}

/**
 * Sets up WIRE on Windows. Paths are WIRE's standards unless a test supplies its own.
 * Returns { installation, store, host, notice } once WIRE's Windows host is registered; notice says when
 * app control refused WIRE.exe and WIRE uses its Node.js launcher instead.
 */
export async function setupWindows({ localAppData = process.env.LOCALAPPDATA, port = 4000, repository = WIRE_REPOSITORY,
    report = () => {}, fetchImpl = fetch } = {}) {
    if (process.platform !== "win32") throw new SetupError("Windows setup runs on Windows.");
    const base = path.join(localAppData, "WorkIQEvidence");
    const installation = path.join(base, "installation-main"), store = path.join(base, "data");
    report("Checking this computer");
    const node = await ensureNode({ toolsDir: path.join(localAppData, "WIRE", "node"), fetchImpl, report });
    const git = await findGit({ localAppData });
    if (!git) throw new SetupError("Git wasn't found. Install Git for Windows, then try again.");
    if (existsSync(installation)) {
        if (!existsSync(path.join(installation, ".git")) || !existsSync(path.join(installation, "scripts", "windows-host", "install.mjs"))) {
            throw new SetupError(`${installation} already exists and isn't a WIRE installation. Nothing was changed.`);
        }
    } else {
        report("Downloading WIRE");
        await mkdir(base, { recursive: true });
        await commandLine(git, ["clone", "--quiet", repository, installation]);
    }
    report("Building WIRE");
    const env = { PATH: `${path.dirname(node)};${path.dirname(git)};${process.env.PATH ?? ""}`, NODE_OPTIONS: "" };
    await commandLine(node, [npmCli(node), "ci", "--no-audit", "--no-fund"], { cwd: installation, env });
    await commandLine(node, [npmCli(node), "run", "build"], { cwd: installation, env });
    await mkdir(store, { recursive: true });
    report("Registering WIRE's launcher");
    const { stdout } = await run(node, [path.join(installation, "scripts", "windows-host", "install.mjs"),
        "--installation", installation, "--data-dir", store, "--port", String(port), "--git", git], { cwd: installation, windowsHide: true, env: { ...process.env, ...env } });
    const lines = stdout.trim().split(/\r?\n/);
    const host = lines.at(-1);
    if (!host?.endsWith("WIRE.exe") && !host?.endsWith("binding.json")) throw new SetupError("WIRE's launcher wasn't registered.");
    // App control refused WIRE.exe; the notice says what was blocked and that WIRE uses Node.js instead.
    const notice = lines.find(line => line.startsWith("WIRE-HOST-NOTICE: "))?.slice(18) ?? null;
    if (notice) report(notice);
    return { installation, store, host, notice };
}

// Sets up and starts WIRE inside the default WSL distribution with WIRE's standard Linux folders.
// The script mirrors setupWindows (verified Node.js download, clone, build) and stays in WSL so
// WIRE's launcher can start that same WIRE again later.
export const WSL_SCRIPT = "$HOME/.local/share/WIRE/wire-wsl.sh";
export async function setupWsl({ port = 4000, repository = WIRE_REPOSITORY, report = () => {}, exec = commandLine, platform = process.platform,
    windowsAppData = () => localAppData() } = {}) {
    if (!["win32", "linux"].includes(platform)) throw new SetupError("WSL setup runs on Windows or Linux.");
    report("Setting up WIRE in WSL");
    const script = await readFile(new URL("./wsl-setup.sh", import.meta.url), "utf8");
    const bash = (command, ...args) => platform === "win32" ? ["wsl.exe", ["-e", "bash", "-lc", command, "wire", ...args]] : ["bash", ["-lc", command, "wire", ...args]];
    await exec(...bash(`mkdir -p "$HOME/.local/share/WIRE" && printf '%s' "$1" > "${WSL_SCRIPT}"`, script.replaceAll("\r\n", "\n")));
    await exec(...bash(`bash "${WSL_SCRIPT}" setup "$1" "$2"`, repository, String(port)),
        { onLine: line => { if (line.startsWith("WIRE-SETUP: ")) report(line.slice(12)); } });
    // Lets the plugin find this WIRE later without starting WSL to look (wire-launcher.mjs wslSetUp).
    const data = await windowsAppData().catch(() => null);
    if (data) {
        await mkdir(path.join(data.local, "WIRE"), { recursive: true });
        await writeFile(path.join(data.local, "WIRE", WSL_MARKER), JSON.stringify({ port, copilot: true }) + "\n");
    }
}
