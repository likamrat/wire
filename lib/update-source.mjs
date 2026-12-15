import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { access, lstat, readdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { isDeepStrictEqual, promisify } from "node:util";
import { latestPublicTag, publishedNotes, releaseFailure, releaseTag, releaseUrl } from "./wire-release.mjs";

const execute = promisify(execFile);
const oid = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const official = /^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)likamrat\/wire(?:\.git)?\/?$/i;
const compatibility = "lib/update-compatibility.json";
const privateRef = "refs/wire-updates/main";
const manual = message => Object.assign(new Error(message), { code: "WIRE_UPDATE_MANUAL" });
const failed = message => Object.assign(new Error(message), { code: "WIRE_UPDATE_FAILED" });

// npm's error code says why an install stopped without exposing its output, URLs or paths.
const npmReasons = [
    [/^EALLOW(?:REMOTE|GIT|FILE|DIRECTORY)$/, "This computer's npm settings refuse a package source the update asks for."],
    [/^(?:E401|E403|ENEEDAUTH)$/, "The configured npm registry refused access."],
    [/^(?:ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ECONNRESET|ETIMEDOUT|ENETUNREACH|ECONNABORTED)$/, "npm couldn't reach the configured registry."],
    [/^EINTEGRITY$/, "A downloaded package didn't match its integrity hash."],
    [/^(?:EBADENGINE|ENOTSUP)$/, "This Node.js or npm version isn't supported."],
    [/^(?:EPERM|EBUSY|EACCES)$/, "A file in the update stage was locked or access was denied."],
    [/^ENOSPC$/, "There is not enough disk space."],
];
function npmFailure(error) {
    if (error.killed) return "npm timed out.";
    const code = /npm (?:error|ERR!) code (E[A-Z0-9_]+)/.exec(String(error.stderr ?? ""))?.[1];
    if (!code) return "Check Node/npm compatibility and network access.";
    return `${npmReasons.find(([pattern]) => pattern.test(code))?.[1] ?? "npm stopped with an error."} (npm ${code})`;
}

async function git(cwd, args, message, timeout = 30000) {
    try {
        const { stdout } = await execute("git", ["-c", `core.hooksPath=${os.devNull}`, "-c", "http.followRedirects=false",
            "-c", "credential.interactive=false", ...args], { cwd, timeout, windowsHide: true,
            env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "Never",
                GIT_SSH_COMMAND: "ssh -o BatchMode=yes -o StrictHostKeyChecking=yes" },
            encoding: "buffer", maxBuffer: 24 * 1024 * 1024 });
        return stdout.toString("utf8").trimEnd();
    } catch (error) {
        // Report known process/filesystem failures without exposing stderr, URLs or paths.
        const stderr = String(error.stderr ?? "");
        const reason = error.killed ? `Git timed out after ${timeout / 1000} seconds.`
            : error.code === "ENOENT" ? "Git or its working directory was not found."
            : /filename too long|file name too long/i.test(stderr) ? "A local Git path is too long."
            : /no space left on device/i.test(stderr) ? "There is not enough disk space."
            : /permission denied|access is denied/i.test(stderr) ? "Git was denied access."
            : /couldn't find remote ref/i.test(stderr) ? "The requested Git ref was not available."
            : Number.isInteger(error.code) ? `Git exited with code ${error.code}.` : "Git could not complete the operation.";
        throw failed(`${message} ${reason}`);
    }
}

async function npmCli() {
    const locations = [process.env.npm_execpath, path.join(path.dirname(process.execPath), "node_modules/npm/bin/npm-cli.js"),
        path.resolve(path.dirname(process.execPath), "../lib/node_modules/npm/bin/npm-cli.js")];
    for (const file of locations) {
        if (!file || !path.isAbsolute(file) || path.basename(file) !== "npm-cli.js") continue;
        try { await access(file); return file; } catch { /* Try the Node distribution's path. */ }
    }

    throw manual("Start this installation with npm start so WIRE can use its own npm.");
}

// The fixture source is injected by local tests; the runtime uses only the fixed official repository.
export function createUpdateSource({ fixtureRemote, channel = process.env.WIRE_UPDATE_CHANNEL ?? "release", fetcher } = {}) {
    let verified, notesRetryAt = 0, notesReason;
    async function inspectInstallation(root) {
        const branch = await git(root, ["symbolic-ref", "-q", "HEAD"], "This installation is not on a local main branch. Update it manually.");
        if (branch !== "refs/heads/main") throw manual("This copy is not on main. Update it manually.");
        const gitdir = await lstat(path.join(root, ".git")).catch(() => null);
        if (!gitdir?.isDirectory() || gitdir.isSymbolicLink()) throw manual("This copy is not a standalone WIRE clone. Update it manually.");
        const remote = await git(root, ["remote", "get-url", "origin"], "This copy has no identifiable origin. Update it manually.");
        if (!official.test(remote) && (!fixtureRemote || !path.isAbsolute(fixtureRemote) || path.resolve(remote) !== path.resolve(fixtureRemote))) {
            throw manual("This copy does not track the official WIRE repository. Update it manually.");
        }
        const status = await git(root, ["status", "--porcelain=v1", "-z", "--untracked-files=normal"], "Could not check the installation for local changes.");
        if (status) throw manual("This copy has local changes. Update it manually; your files were not changed.");
        const installed = await git(root, ["rev-parse", "--verify", "HEAD^{commit}"], "Could not identify the installed WIRE build.");
        return { installed };
    }
    async function checkMain(root, running, { automatic = false, lastCheck, installedRelease, staging = false, testBuild } = {}) {
        const previous = verified;
        verified = undefined;
        const { installed } = await inspectInstallation(root);
        if (!oid.test(running)) throw manual("The running build is not identified. Update manually.");
        const remote = await git(root, ["remote", "get-url", "origin"], "Could not identify the WIRE repository.");
        if (!official.test(remote) && remote !== fixtureRemote && (!fixtureRemote || path.resolve(remote) !== path.resolve(fixtureRemote))) throw manual("The WIRE origin changed. Check this installation manually.");
        // Between daily Git verifications, probe only the stable publication. Manual
        // checks and staging always re-read main and the tag, even for an unchanged feed.
        const reusable = automatic && previous?.root === root && previous.running === running && previous.installed === installed
            && previous.remote === remote && Date.now() - previous.verifiedAt < 86400000;
        const tag = channel === "release" ? await latestPublicTag(fetcher) : null;
        if (reusable && tag === previous.tag && !(previous.result.notesRetryAt && previous.result.notesRetryAt <= Date.now())) {
            verified = previous;
            return previous.result;
        }
        await git(root, ["fetch", "--no-tags", "--no-recurse-submodules", "--no-write-fetch-head", remote,
            `+refs/heads/main:${privateRef}`], "Could not check main. Check your network and Git access to the WIRE repository.", 60000);
        const main = await git(root, ["rev-parse", "--verify", `${privateRef}^{commit}`], "Could not resolve the main build.");
        if (testBuild?.commit === running && channel === "release" && main !== running
            && await git(root, ["merge-base", running, main], "The test build and official main have different histories.") === main) {
            return { installed: running, candidate: null, channel, fingerprint: running,
                message: "This test build is ahead of official main. No compatible release is available yet." };
        }
        for (const ancestor of new Set([running, installed])) {
            await git(root, ["merge-base", "--is-ancestor", ancestor, main],
                "This copy and main have different histories. Update manually; no changes were made.");
        }
        let target = main, release = null, message, notesUnavailable;
        if (channel === "release") {
            const tagRef = `refs/wire-updates/releases/${tag}`;
            const remoteTag = `refs/tags/${tag}`;
            const listing = await git(root, ["ls-remote", "--tags", remote, remoteTag, `${remoteTag}^{}`], "Could not verify the published release tag.");
            const refs = new Map(listing.split("\n").map(line => line.split("\t").reverse()));
            target = refs.get(`${remoteTag}^{}`) ?? refs.get(remoteTag);
            if (!oid.test(target ?? "")) throw releaseFailure("The published release tag is missing.");
            await git(root, ["merge-base","--is-ancestor",target,main], "The published release is not on official main.");
            const known = await git(root, ["for-each-ref","--format=%(objectname)",tagRef], "Could not read the previously verified release.");
            if (known && known !== target) throw failed("The published tag changed after it was verified. Nothing was installed.");
            await git(root, ["update-ref",tagRef,target,known || "0".repeat(target.length)], "Could not pin the verified release.");
            const common = await git(root, ["merge-base",running,target], "This installation and the release have different histories.");
            if (common === target && target !== running) { target = running; message = "This build is ahead of the published release."; }
            else if (common !== running) throw failed("The published release is not a forward update to the running build.");
            else {
                const saved = [lastCheck?.release, installedRelease, previous?.result.release].find(r => r?.commit === target && r.tag === tag && r.notes);
                notesRetryAt = Math.max(notesRetryAt, lastCheck?.notesRetryAt ?? 0);
                release = { tag, notes: saved?.notes ?? "", url: releaseUrl(tag) };
                notesUnavailable = release.notes ? undefined : lastCheck?.notesUnavailable ?? previous?.result.notesUnavailable ?? notesReason;
                if (!release.notes && !staging && Date.now() >= notesRetryAt) {
                    try { release.notes = await publishedNotes(tag, fetcher); notesRetryAt = 0; notesUnavailable = notesReason = undefined; }
                    catch (error) {
                        if (!error.temporary) throw error;
                        notesRetryAt = Math.max(error.retryAt ?? 0, Date.now() + 3600000);
                        notesUnavailable = notesReason = error.message;
                    }
                }
            }
        } else if (channel !== "main") throw manual("Unknown WIRE update channel. Use release or main.");
        // Why notes are missing is outside the fingerprint: it never changes which build is offered.
        const fingerprint = createHash("sha256").update(JSON.stringify([channel,target,release])).digest("hex");
        const result = { installed: running, candidate: target === running ? null : target, channel, fingerprint,
            ...(release && { release: { ...release, commit: target } }), ...(notesRetryAt > Date.now() && { notesRetryAt }),
            ...(release && !release.notes && notesUnavailable && { notesUnavailable }), ...(message && { message }) };
        if (tag) verified = { root, running, installed, remote, tag, result, verifiedAt: Date.now() };
        return result;
    }
    async function stageMain(root, info, directory) {
        if (!info || !oid.test(info.installed) || !oid.test(info.candidate)) throw failed("No verified update was selected.");
        const verifySelection = async () => {
            const now = await checkMain(root, info.installed, { lastCheck: info, staging: true });
            if (now.candidate !== info.candidate || now.fingerprint !== info.fingerprint) throw failed("The available update changed. Check for updates again.");
            return now;
        };
        const now = await verifySelection();
        await stage(root, info, directory, now.release ? `refs/wire-updates/releases/${now.release.tag}` : privateRef);
        // A release may be withdrawn while npm is building.
        if (now.release) await verifySelection();
        return { commit: info.candidate, fingerprint: now.fingerprint };
    }

    // Only the stamp stays off main. Run its direct parent so the eventual
    // published release must still pass ordinary forward-ancestry checks.
    async function stageTest(root, previous, { version, stamp }, directory) {
        const branch = `plugin-test-v${version.split("-")[0]}`, remoteRef = `refs/heads/${branch}`;
        const localRef = `refs/wire-updates/tests/${stamp}`;
        const { installed } = await inspectInstallation(root);
        const remote = await git(root, ["remote", "get-url", "origin"], "Could not identify the WIRE origin.");
        if (!official.test(remote) && (!fixtureRemote || path.resolve(remote) !== path.resolve(fixtureRemote))) throw manual("The WIRE origin changed.");
        const verifyTip = async () => {
            if ((await inspectInstallation(root)).installed !== installed
                || await git(root, ["ls-remote", "--heads", remote, remoteRef], "Could not verify the test channel.") !== `${stamp}\t${remoteRef}`)
                throw failed("The test channel does not match the selected commit.");
        };
        await verifyTip();
        await git(root, ["fetch", "--no-tags", "--no-recurse-submodules", "--no-write-fetch-head", remote,
            `${remoteRef}:${localRef}`, `+refs/heads/main:${privateRef}`], "Could not fetch the selected test channel.", 90000);
        const [actual, commit, extra] = (await git(root, ["rev-list", "--parents", "-1", localRef], "Could not verify the test commit.")).split(" ");
        if (actual !== stamp || !commit || extra || commit === previous.commit) throw failed("Select a new test host with one stamp-only commit.");
        const main = await git(root, ["rev-parse", "--verify", privateRef], "Could not verify official main.");
        if (previous.release) await git(root, ["merge-base", "--is-ancestor", previous.commit, main], "The installed release is no longer on official main.");
        for (const [from, to] of [[installed, previous.commit], [previous.commit, commit], [privateRef, commit]]) {
            await git(root, ["merge-base", "--is-ancestor", from, to], "The selected test host must follow the installed build and official main.");
        }
        const catalog = ".github/plugin/marketplace.json", manifest = "plugin/plugin.json";
        const changed = await git(root, ["diff", "--name-only", commit, stamp], "Could not verify the test stamp.");
        if (changed !== `${catalog}\n${manifest}`) throw failed("Only the plugin version and marketplace pin may change in a test stamp.");
        const json = async (ref, file) => JSON.parse(await git(root, ["show", `${ref}:${file}`], "The selected test manifest is missing."));
        const plugin = await json(commit, manifest), market = await json(commit, catalog), entry = market.plugins?.[0];
        if (plugin.name !== "wire" || market.name !== "wire" || market.plugins?.length !== 1 || entry?.name !== "wire"
            || !releaseTag.test(`v${plugin.version}`) || plugin.version !== entry.version || entry.source?.ref !== `v${plugin.version}`
            || entry.source?.source !== "github" || entry.source.repo !== "likamrat/wire" || entry.source.path !== "plugin")
            throw failed("The test commit does not identify the WIRE marketplace plugin.");
        plugin.version = entry.version = version;
        entry.source.ref = branch;
        if (!isDeepStrictEqual(plugin, await json(stamp, manifest)) || !isDeepStrictEqual(market, await json(stamp, catalog)))
            throw failed("The plugin version or channel pin does not match the selected test build.");
        await stage(root, { installed: previous.commit, candidate: commit }, directory, localRef, stamp);
        return { commit, async verify() {
            await verifyTip();
            if (await git(root, ["ls-remote", "--heads", remote, "refs/heads/main"], "Could not verify official main.") !== `${main}\trefs/heads/main`)
                throw failed("Official main changed during setup. Verify the selection again.");
        } };
    }

    async function stage(root, info, directory, ref, expected = info.candidate) {
        const { installed } = await inspectInstallation(root);
        const contracts = await Promise.all([...new Set([installed, info.installed, info.candidate])].map(commit =>
            git(root, ["rev-parse", "--verify", `${commit}:${compatibility}`], "This build has no compatible update contract. Update it manually.")));
        if (new Set(contracts).size !== 1) throw manual("This build changes the store, launcher or adapter contract. A manual upgrade is required.");
        const entries = await readdir(directory);
        if (entries.length || (await lstat(directory)).isSymbolicLink()
            || path.resolve(root) === path.resolve(directory)) throw failed("A new, empty stage directory is required.");
        await git(directory, ["init", "--quiet"], "Could not create an isolated update stage.");
        if (process.platform === "win32") {
            await git(directory, ["config", "--local", "core.longpaths", "true"], "Could not enable long paths in the new update stage.");
        }
        await git(directory, ["fetch", "--quiet", "--no-tags", "--no-recurse-submodules", root, ref], "Could not copy the verified history into the update stage.", 90000);
        const fetched = await git(directory, ["rev-parse", "--verify", "FETCH_HEAD^{commit}"], "Could not identify the staged main revision.");
        if (fetched !== expected) throw failed("The available update changed during staging. Check for updates again.");
        await git(directory, ["checkout", "--quiet", "--detach", info.candidate], "Could not prepare the pinned WIRE tree.");
        const cli = await npmCli();
        const options = { cwd: directory, timeout: 300000, maxBuffer: 8 * 1024 * 1024, windowsHide: true,
            env: { ...process.env, npm_config_engine_strict: "true", npm_config_audit: "false", npm_config_fund: "false",
                PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD: "1" } };
        try { await execute(process.execPath, [cli, "ci", "--include=dev"], options); }
        catch (error) { throw failed(`The update dependencies could not be installed. ${npmFailure(error)} WIRE is still running.`); }
        try { await execute(process.execPath, [cli, "run", "build"], options); }
        catch { throw failed("The new WIRE browser build failed. The running app was not changed."); }
    }
    return { inspectInstallation, checkMain, stageMain, stageTest, channel };
}

export const { inspectInstallation, checkMain, stageMain, stageTest, channel } = createUpdateSource();
