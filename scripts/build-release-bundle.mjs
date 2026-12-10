// Builds WIRE's prebuilt release bundles, so setup needs no npm or build:
//   node scripts/build-release-bundle.mjs --tag v0.2.16 --out <folder> [--commit <sha>] [--platform win32,linux]
// Each bundle (wire-<tag>-<platform>-x64.tar.gz) holds dist/ and production node_modules/ built from the tag's exact commit
// with LF line endings, the way a clone made with `git clone -c core.autocrlf=false` checks it out. Both folders are
// git-ignored, so that clone stays clean for in-app updates. dist/wire-bundle.json says what it was built from, and
// SHA256SUMS in --out lists every bundle there. Upload both to the release (see docs/development.md).
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { access, cp, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs, promisify } from "node:util";
import { releaseTag } from "../lib/wire-release.mjs";

const run = promisify(execFile);
const root = fileURLToPath(new URL("../", import.meta.url));
const PLATFORMS = { win32: { os: "win32" }, linux: { os: "linux", libc: "glibc" } };

export const bundleName = (tag, platform) => `wire-${tag}-${platform}-x64.tar.gz`;

async function npmCli() {
    for (const file of [process.env.npm_execpath, path.join(path.dirname(process.execPath), "node_modules/npm/bin/npm-cli.js"),
        path.resolve(path.dirname(process.execPath), "../lib/node_modules/npm/bin/npm-cli.js")]) {
        if (!file || path.basename(file) !== "npm-cli.js") continue;
        try { await access(file); return file; } catch {}
    }
    throw Error("npm wasn't found next to Node.js.");
}

async function sha256(file) {
    return createHash("sha256").update(await readFile(file)).digest("hex");
}

// Rewrites SHA256SUMS from every bundle in the folder, in sha256sum's format.
export async function writeSums(out) {
    const names = (await readdir(out)).filter(name => /^wire-v.+-(win32|linux)-x64\.tar\.gz$/.test(name)).sort();
    const lines = [];
    for (const name of names) lines.push(`${await sha256(path.join(out, name))}  ${name}`);
    await writeFile(path.join(out, "SHA256SUMS"), lines.join("\n") + "\n");
    return lines;
}

export async function buildBundles({ tag, commit, out, platforms = ["win32", "linux"], report = console.log }) {
    if (!releaseTag.test(tag ?? "")) throw Error("Use a release tag like v0.2.16.");
    if (!out || !path.isAbsolute(out)) throw Error("Supply an absolute --out folder.");
    for (const platform of platforms) if (!PLATFORMS[platform]) throw Error(`Unknown platform ${platform}; use win32 or linux.`);
    const git = (...args) => run("git", args, { cwd: root, windowsHide: true }).then(({ stdout }) => stdout.trim());
    const target = await git("rev-parse", "--verify", `${commit ?? tag}^{commit}`);
    const npm = [await npmCli()];
    const temp = await mkdtemp(path.join(os.tmpdir(), "wire-bundle-"));
    try {
        const source = path.join(temp, "source");
        report(`Building ${tag} (${target}).`);
        await run("git", ["clone", "--quiet", "--no-hardlinks", "-c", "core.autocrlf=false", root, source], { windowsHide: true });
        await run("git", ["-C", source, "checkout", "--quiet", "--detach", target], { windowsHide: true });
        const npmIn = (cwd, args) => run(process.execPath, [...npm, ...args, "--no-audit", "--no-fund"], { cwd, windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
        await npmIn(source, ["ci"]);
        await npmIn(source, ["run", "build"]);
        await mkdir(out, { recursive: true });
        for (const platform of platforms) {
            // Production dependencies only, with the native parts for that platform; the build itself stays the same.
            const stage = path.join(temp, platform);
            await mkdir(stage);
            for (const file of ["package.json", "package-lock.json"]) await cp(path.join(source, file), path.join(stage, file));
            const { os: npmOs, libc } = PLATFORMS[platform];
            await npmIn(stage, ["ci", "--omit=dev", "--ignore-scripts", `--os=${npmOs}`, "--cpu=x64", ...(libc ? [`--libc=${libc}`] : [])]);
            await cp(path.join(source, "dist"), path.join(stage, "dist"), { recursive: true });
            await writeFile(path.join(stage, "dist", "wire-bundle.json"), JSON.stringify({ schemaVersion: 1, tag, commit: target, platform, arch: "x64" }) + "\n");
            const file = path.join(out, bundleName(tag, platform));
            await rm(file, { force: true });
            await run("tar", ["-czf", file, "dist", "node_modules"], { cwd: stage, windowsHide: true });
            report(`Wrote ${file}.`);
        }
        return { commit: target, sums: await writeSums(out) };
    } finally {
        await rm(temp, { recursive: true, force: true });
    }
}

const invoked = process.argv[1] ? path.resolve(process.argv[1]) : "";
if (invoked.toLowerCase() === fileURLToPath(import.meta.url).toLowerCase()) {
    try {
        const { values } = parseArgs({ options: { tag: { type: "string" }, commit: { type: "string" }, out: { type: "string" }, platform: { type: "string" } } });
        const { sums } = await buildBundles({ tag: values.tag, commit: values.commit, out: values.out && path.resolve(values.out),
            platforms: values.platform ? values.platform.split(",") : undefined });
        console.log(`SHA256SUMS:\n${sums.join("\n")}`);
    } catch (error) {
        console.error(error.stderr?.toString().trim() || error.message);
        process.exitCode = 1;
    }
}
