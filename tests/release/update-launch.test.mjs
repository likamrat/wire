import test from "node:test";
import assert from "node:assert/strict";
import { execFile, execFileSync, fork, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { copyFile, mkdir, mkdtemp, readFile, readdir, rename, rm, symlink, writeFile } from "node:fs/promises";
import { release, tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import { fixture as interaction } from "../support/helpers.mjs";
import { loadBoardState, replaceEvidence } from "../../lib/store.mjs";
import { createDeletionController } from "../../lib/deletion.mjs";
import { initialSessionState, sessionStorage } from "../../lib/microsoft-session-state.mjs";

const project = fileURLToPath(new URL("../../", import.meta.url));
const activationTest = process.platform === "win32" || process.platform === "linux" && /microsoft/i.test(release()) ? test : test.skip;
async function eventually(read, predicate, max = 30000) {
    let last;
    for (const until = Date.now() + max; Date.now() < until;) {
        try { last = await read(); if (predicate(last)) return last; } catch (e) { last = e.message; }
        await delay(40);
    }
    assert.fail("Fixture condition timed out: " + JSON.stringify(last));
}

// Actual npm script, launcher, stageMain, direct child entry, receipt DB and IPC
// bridge. Only the repository origin, application payload and store are synthetic.
const fixtureServer = `
import { createServer } from "node:http";
import { writeFile, readFile, appendFile, mkdir, unlink } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { createUpdateBridge } from "./update-bridge.mjs";
export async function startServer({dataDir}, controller, options) {
    const build = process.env.WIRE_UPDATE_BUILD, runtimeId = randomUUID();
    const file = name => path.join(dataDir,name);
    const clientEntry = "/assets/client/main-" + (build || "00000000").slice(0,8) + ".js";
    const behavior = (await readFile(new URL("./behavior.txt",import.meta.url),"utf8")).trim();
    const log = event => appendFile(file("events"),JSON.stringify({event,build,runtimeId})+"\\n");
    if (behavior === "partial-init") { await log("touched-store"); throw Error("startup failed after store access"); }
    let fenced = false;
    const bridge = createUpdateBridge({quiesce() {
        if (existsSync(file("busy"))) throw Error("fixture is busy"); fenced = true;
    }, resume() { fenced = false; }});
    const server = createServer(async (req,res) => {
        try {
            if (req.url === "/health") return res.end(JSON.stringify({service:"workiq-evidence",protocol:1,build,runtimeId,clientEntry}));
            if (req.url === "/fixture-store") return res.end(JSON.stringify({dataDir, pinned:process.env.WORKIQ_EVIDENCE_DATA_DIR}));
            if (req.url === clientEntry) {
                if (behavior === "hold") { await log("health-pending"); return; }
                res.writeHead(behavior === "bad" ? 503 : 200,{"Content-Type":"text/javascript"});return res.end("export {};");
            }
            if (req.url === "/crash") { res.end("bye"); setImmediate(()=>process.exit(7)); return; }
            if (req.url !== "/api/app-update" || fenced) {res.writeHead(409); return res.end("{}");}
            let text = ""; for await(const chunk of req) text += chunk;
            res.end(JSON.stringify(await bridge.request(JSON.parse(text))));
        } catch(e) {res.writeHead(409);res.end(JSON.stringify({error:e.message}));}
    });
    await new Promise((resolve,reject)=>server.once("error",reject).listen(options.port,"127.0.0.1",resolve));
    await mkdir(dataDir,{recursive:true});
    await writeFile(file("single-writer"),runtimeId,{flag:"wx"});
    await log("start");
    return {server,runtimeId,clientEntry,url:"http://127.0.0.1:"+server.address().port+"/",close:async()=>{
        bridge.close(); server.closeAllConnections(); await new Promise(resolve=>server.close(resolve));
        if(await readFile(file("single-writer"),"utf8")!==runtimeId) throw Error("fixture lost its writer");
        await unlink(file("single-writer"));await log("close");
    }};
}`;

async function fixture(t, host, releaseFeed = false, development = false) {
    const base = await mkdtemp(path.join(tmpdir(), "wire-lch-"));
    const origin = path.join(base, "origin"), root = path.join(base, "user clone"), store = path.join(base, "store");
    const children = new Set();
    t.after(async () => {
        try { for (const app of children) { if (app.child.connected) app.child.disconnect(); await app.done; } }
        finally { await rm(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
    });
    await Promise.all([mkdir(path.join(origin, "lib"), { recursive: true }), mkdir(path.join(origin, "scripts"), { recursive: true }),
        mkdir(store, { recursive: true })]);
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
        /^(PATH|PATHEXT|OS|WINDIR|SystemRoot|ComSpec|SystemDrive|NUMBER_OF_PROCESSORS)$/i.test(key)));
    Object.assign(env, { USERPROFILE: base, HOME: base, LOCALAPPDATA: base, APPDATA: base, TMP: base, TEMP: base, TMPDIR: base,
        COPILOT_HOME: path.join(base, "empty-copilot"), GH_CONFIG_DIR: path.join(base, "empty-gh"), WIRE_RELEASE_NOTES_FETCH: "off",
        GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: path.join(base, "no-git-config"), npm_config_offline: "true",
        npm_config_cache: path.join(base, "cache"), WORKIQ_EVIDENCE_DATA_DIR: store });
    const git = (cwd, ...args) => execFileSync("git", ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid",
        "-c", "commit.gpgSign=false", ...args], { env, cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
    for (const file of ["scripts/start.mjs", "scripts/launch.mjs", "lib/update-launch.mjs", "lib/update-launch-artifact.mjs",
        "lib/update-launch-child.mjs", "lib/update-launch-state.mjs", "lib/update-source.mjs", "lib/wire-release.mjs", "lib/update-compatibility.json",
        "lib/update-bridge.mjs", "lib/paths.mjs", "lib/runtime-endpoint.mjs"]) {
        await copyFile(path.join(project, file), path.join(origin, file));
    }
    if (releaseFeed === "published") {
        // GUI startup strips NODE_OPTIONS. Use the fixture origin and publication
        // feed in every copy (base, bootstrap, staged child), with real Git checks.
        env.GIT_ALLOW_PROTOCOL = "file";
        await mkdir(path.join(origin, "scripts", "windows-host"));
        const plugin = path.join(origin, "plugin", "com.github.copilot", "extensions", "wire");
        await mkdir(plugin, { recursive: true });
        await writeFile(path.join(plugin, "wire-launcher.mjs"), `import {existsSync} from "node:fs";
            export async function verifyTestShortcuts(binding) {
                if (existsSync(binding.root+"/.git/no-inventory")) return {verified:false,message:"Cannot read shortcut locations"};
                return existsSync(binding.root+"/.git/missing-stop") ? {verified:false, missing:["stop"], message:"Missing Stop WIRE"}
                    : {verified:true,start:true,stop:true};
            }`);
        for (const file of ["lib/choose-port.mjs", "scripts/windows-host/install.mjs", "scripts/windows-host/managed.mjs",
            "scripts/windows-host/background.mjs", "scripts/windows-host/WireHost.cs"]) {
            await copyFile(path.join(project, file), path.join(origin, file));
        }
        const file = path.join(origin, "lib", "update-source.mjs");
        const implementation = await readFile(file, "utf8");
        await writeFile(file, implementation.replace("= createUpdateSource();", `= createUpdateSource({
            fixtureRemote:${JSON.stringify(origin)}, channel:"release", fetcher:async url=>{
                const {readFile}=await import("node:fs/promises");
                const release=JSON.parse(await readFile(${JSON.stringify(path.join(base,"offer.json"))},"utf8"));
                if(url.endsWith("/latest")) return new Response(null,{status:302,headers:{location:release.url}});
                if(url.endsWith(".atom")) return new Response(null,{status:404});
                return Response.json({tag_name:release.tag,html_url:release.url,draft:false,prerelease:false,published_at:"2026-10-01T12:00:00Z",body:"Test baseline."});
            }
        });`));
    } else if (development && process.platform === "win32") {
        // The real GUI strips NODE_OPTIONS. Put the existing local source fixture in
        // the invented repository instead; retain production channel and Git checks.
        await rename(path.join(origin, "lib", "update-source.mjs"), path.join(origin, "lib", "fixture-source.mjs"));
        await writeFile(path.join(origin, "lib", "update-source.mjs"), `import {createUpdateSource} from "./fixture-source.mjs";
            export {createUpdateSource}; export const {inspectInstallation, checkMain, stageMain, channel}
                = createUpdateSource({fixtureRemote:${JSON.stringify(origin)}});`);
        env.GIT_ALLOW_PROTOCOL = "file";
    }
    const scripts = JSON.parse(await readFile(path.join(project, "package.json"), "utf8")).scripts;
    for (const [file, text] of Object.entries({
        "package.json": JSON.stringify({ name: "wire-fixture", version: "1.0.0", scripts: { start: scripts.start, build: "node -e \"process.exit(0)\"" } }),
        "package-lock.json": '{"name":"wire-fixture","version":"1.0.0","lockfileVersion":3,"packages":{"":{"name":"wire-fixture","version":"1.0.0"}}}',
        ".gitignore": "node_modules/\ndist/\n",
        "lib/behavior.txt": "original",
        "lib/store.mjs": "export class BoardError extends Error {}",
        "lib/branding.mjs": "export const PRODUCT_NAME='WIRE';",
        "lib/server.mjs": fixtureServer,
        "lib/runtime-access.mjs": "export function createCopilotRuntimeAccess(){ throw Error('fixture must not query sources'); }",
        "lib/copilot-agent.mjs": "export const createCopilotAgent=()=>undefined;",
        "lib/export.mjs": "export const createExportController=()=>({});",
    })) await writeFile(path.join(origin, file), text);
    git(origin, "init", "-qb", "main"); git(origin, "add", "."); git(origin, "commit", "-qm", "Invented base");
    const original = git(origin, "rev-parse", "HEAD");
    git(base, "clone", "--quiet", origin, root);
    await mkdir(path.join(root, "node_modules"));
    await symlink(path.join(project, "node_modules", "esbuild"), path.join(root, "node_modules", "esbuild"),
        process.platform === "win32" ? "junction" : "dir");
    const sourceURL = pathToFileURL(path.join(root, "lib", "update-source.mjs")).href;
    const stageLog = path.join(base, "stage-operations");
    const source = `import {createUpdateSource} from ${JSON.stringify(sourceURL)};
        import {appendFile,readFile} from "node:fs/promises";
        const implementation=createUpdateSource({fixtureRemote:${JSON.stringify(origin)},channel:"main"});
        export const {inspectInstallation}=implementation;
        export const channel=${JSON.stringify(releaseFeed ? "release" : "main")};
        export const checkMain=${releaseFeed ? `async (root, running) => {
            const release=JSON.parse(await readFile(${JSON.stringify(path.join(base,"offer.json"))},"utf8"));
            return {installed:running,candidate:running===release.commit?null:release.commit,release,channel,fingerprint:"1".repeat(64)};
        }` : "implementation.checkMain"};
        export async function stageMain(...args) {
            const record=event=>appendFile(${JSON.stringify(stageLog)},event+"\\n");
            await record("stageMain: fetching, verifying, installing and building");
            try {const staged=await implementation.stageMain(...args); await record("stageMain: built "+staged.commit); return staged;}
            catch(error) {await record("stageMain: "+error.message);throw error;}
        }`;
    const hook = path.join(base, "fixture-origin.mjs");
    const hostModule = host && "export * from 'node:os'; export const platform=()=>" + JSON.stringify(host[0])
        + ",release=()=>" + JSON.stringify(host[1]) + ";";
    await writeFile(hook, `import {registerHooks} from "node:module";registerHooks({resolve(s,c,next){
      if(${Boolean(host)} && c.parentURL===${JSON.stringify(pathToFileURL(path.join(root,"lib","update-launch.mjs")).href)} && s==="node:os")
        return {url:${JSON.stringify("data:text/javascript," + encodeURIComponent(hostModule || ""))},shortCircuit:true};
      if(c.parentURL===${JSON.stringify(pathToFileURL(path.join(root,"lib","update-launch.mjs")).href)} && s==="./update-source.mjs")
        return {url:${JSON.stringify("data:text/javascript," + encodeURIComponent(source))},shortCircuit:true};return next(s,c);}});`);
    if (releaseFeed !== "published") env.NODE_OPTIONS = "--import=" + pathToFileURL(hook).href;
    if (!development) await writeFile(path.join(store, "evidence"), "invented preserved bytes");
    function launch({ dataDir = store, npm = false, args = [], port = 0, selectedMain, development = false, installed = false } = {}) {
        const entry = npm ? [process.env.npm_execpath, path.join(path.dirname(process.execPath), "node_modules/npm/bin/npm-cli.js"),
            path.resolve(path.dirname(process.execPath), "../lib/node_modules/npm/bin/npm-cli.js")].find(file => file && existsSync(file))
            : path.join(root, "scripts", "launch.mjs");
        const childEnv = { ...env, WORKIQ_EVIDENCE_DATA_DIR: dataDir };
        if (dataDir === null) delete childEnv.WORKIQ_EVIDENCE_DATA_DIR;
        const child = fork(entry, [...(npm ? ["start", "--"] : []), ...(selectedMain ? ["--start-main", selectedMain] : development ? ["--development-main"] : installed ? ["--start-installed",root] : []),
            "--port", String(port), ...args], { cwd: root, execArgv: [],
            stdio: ["ignore", "pipe", "pipe", "ipc"], env: childEnv });
        const app = { child, stdout: "", stderr: "", exit: null };
        child.stdout.on("data", chunk => { app.stdout += chunk; });
        child.stderr.on("data", chunk => { app.stderr += chunk; });
        app.done = new Promise(resolve => child.once("exit", (code, signal) => {
            app.exit = { code, signal }; children.delete(app); resolve(app.exit);
        }));
        children.add(app);
        app.ready = async () => {
            await eventually(() => ({ exit: app.exit, stdout: app.stdout, stderr: app.stderr }), v => v.exit || /ready at/.test(v.stdout));
            assert.equal(app.exit, null, app.stderr);
            const url = /ready at (http:\/\/127\.0\.0\.1:\d+\/)/.exec(app.stdout)[1];
            await eventually(() => request(url, "status"), data => typeof data.supported === "boolean");
            return url;
        };
        return app;
    }
    async function commit(behavior, incompatible = false) {
        await writeFile(path.join(origin, "lib", "behavior.txt"), behavior);
        if (incompatible) await writeFile(path.join(origin, "lib", "update-compatibility.json"),
            '{"launcherProtocol":1,"storeReadWriteProtocol":1,"canvasAdapterProtocol":1}\n');
        git(origin, "commit", "-qam", "Invented next build");
        return git(origin, "rev-parse", "HEAD");
    }
    const events = async () => (await readFile(path.join(store, "events"), "utf8")).trim().split("\n").map(JSON.parse);
    return { original, root, store, origin, commit, launch, events, git, stageLog, env,
        offer: (commit,tag) => writeFile(path.join(base,"offer.json"),JSON.stringify({ commit,tag,notes:"Test baseline.",url:`https://github.com/likamrat/wire/releases/tag/${tag}` })) };
}
async function request(url, action, args) {
    // Status polling can abandon one read. A real check/apply may be waiting on
    // the local Git/IPC operation: its original result belongs to the enclosing lifecycle test.
    const response = await fetch(url + "api/app-update", { method: "POST", body: JSON.stringify({ action, ...args }),
        ...(action === "status" ? { signal: AbortSignal.timeout(2000) } : {}) });
    return response.json();
}
const phase = (url, expected, max) => eventually(() => request(url, "status"), state => state.phase === expected, max);
const stop = async app => { app.child.disconnect(); assert.equal((await app.done).code, 0, app.stderr); };

async function awaitCandidateEvent(f, app, url, candidate, event) {
    const evidence = await eventually(async () => {
        const events = await f.events();
        const reached = events.some(row => row.build === candidate && row.event === event);
        if (reached || app.exit) return { reached, events };
        const status = await request(url, "status").catch(() => null);
        return { reached, events, status };
    }, e => e.reached || app.exit || e.status?.phase === "error").catch(error => ({ error: error.message }));
    if (evidence.reached) return;
    const staging = await readFile(f.stageLog, "utf8").catch(() => "stageMain not reached");
    assert.fail(`Candidate ${candidate} did not reach ${event}; evidence: ${JSON.stringify(evidence)}; `
        + `staging: ${staging.trim()}; launcher exit: ${JSON.stringify(app.exit)}; stderr: ${app.stderr.slice(-1500)}`);
}

async function assertRefused(app, reason) {
    await eventually(() => ({ exit: app.exit, stdout: app.stdout }), v => v.exit || /ready at/.test(v.stdout));
    assert.equal(app.exit?.code, 1, app.stdout + app.stderr);
    assert.match(app.stderr, reason);
}

async function settledRelease(t) {
    const f = await fixture(t, undefined, "published");
    const app = f.launch(), url = await app.ready(), port = Number(new URL(url).port);
    const stable = await f.commit("settled release");
    f.git(f.origin, "tag", "v1.0.1", stable);
    await f.offer(stable, "v1.0.1");
    assert.equal((await request(url, "check")).candidate, stable);
    assert.equal((await request(url, "apply", {candidate:stable})).phase, "preparing");
    assert.equal((await phase(url, "current")).installedRelease.commit, stable);
    await stop(app);
    return { ...f, port, url, stable };
}

async function stampTest(f, channel, version, { previous, incompatible = false, realStore = false } = {}) {
    const manifests = async (version, ref) => {
        await writeFile(path.join(f.origin,"plugin","plugin.json"), JSON.stringify({ name:"wire", version }));
        await writeFile(path.join(f.origin,".github","plugin","marketplace.json"), JSON.stringify({ name:"wire",
            plugins:[{ name:"wire", version, source:{ source:"github",repo:"likamrat/wire",ref,path:"plugin" } }] }));
    };
    await mkdir(path.join(f.origin,"plugin"),{recursive:true});
    await mkdir(path.join(f.origin,".github","plugin"),{recursive:true});
    f.git(f.origin,"switch","-qC",channel,previous ?? "main");
    if (realStore) {
        // Use the production reader, store, recovery and leases with no source timers or discovery.
        const module = name => JSON.stringify(pathToFileURL(path.join(project, "lib", name + ".mjs")).href);
        for (const name of ["runtime-access", "export", "update-launch-recovery"]) {
            await writeFile(path.join(f.origin, "lib", name + ".mjs"), `export * from ${module(name)};`);
        }
        await writeFile(path.join(f.origin, "lib", "server.mjs"), `import {startServer as start} from ${module("server")};
            export const startServer=(ctx,reports,options)=>start(ctx,reports,{...options, collector:{timers:false,cliDetection:null}});`);
    }
    await manifests("1.0.1","v1.0.1");
    // The fixture has no desktop shortcuts. Stand in only for the plugin's
    // readback, which has separate in-memory Windows shortcut coverage.
    const extensions = path.join(f.origin, "plugin", "com.github.copilot", "extensions", "wire");
    await mkdir(extensions, { recursive: true });
    await writeFile(path.join(extensions, "wire-launcher.mjs"), `import { readFile } from "node:fs/promises";
        export async function followRunningHost({installation}) {
            const host = await readFile(installation + "/.git/fixture-links", "utf8").catch(() => null);
            return host?.endsWith(".exe") ? { verified:true, host, start:true, stop:true }
                : { verified:false, missing:host?.split("+"), message:"No matching links." };
        }`);
    f.git(f.origin,"add",".");
    await f.commit(`reviewed test host ${version}`, incompatible);
    await manifests(version,channel);
    f.git(f.origin,"commit","-qam","Test stamp only");
    const stamp = f.git(f.origin,"rev-parse","HEAD");
    f.git(f.origin,"switch","-q","main");
    return stamp;
}

async function registerWindowsHost(f, ...args) {
    const installer = path.join(f.root, "scripts", "windows-host", "install.mjs");
    const entry = f.interruptRegistration ? ["--input-type=module", "-e", `
        import {install} from ${JSON.stringify(pathToFileURL(installer).href)};
        await install(process.argv.slice(1), {move:async()=>{ throw Error("Interrupted before publishing the binding"); }});
    `, "--"] : [installer];
    const { stdout } = await promisify(execFile)(process.execPath, [...entry,
        "--installation", f.root, "--data-dir", f.store, "--port", String(f.port), ...args],
    { cwd: f.root, env: f.env, windowsHide: true, timeout: 90000 });
    return path.dirname(stdout.trim().split(/\r?\n/).at(-1));
}

const installTestHost = (f, version, stamp) => registerWindowsHost(f, "--start-installed", "--test-version", version, "--test-commit", stamp);

async function resumeInterruptedEnrollment(f, version, stamp) {
    await assert.rejects(installTestHost({ ...f, interruptRegistration: true }, version, stamp), /Interrupted before publishing/);
    const recover = selected => registerWindowsHost(f, "--start-installed", "--test-version", version, "--test-commit", selected, "--recover-test");
    const before = await f.events();
    await assertRefused(f.launch({ port: f.port }), /not compatible/);
    await assertRefused(f.launch({ installed: true, port: f.port }), /settled installed release/);
    await assert.rejects(recover("f".repeat(40)), /does not match/);
    const registrations = path.join(f.env.LOCALAPPDATA, "WIRE", "WindowsHost");
    const pending = (await readdir(registrations)).filter(name => name.startsWith("install-"));
    assert.equal(pending.length, 1);
    const entry = path.join(registrations, pending[0], "background.mjs");
    const bytes = await readFile(entry);
    await writeFile(entry, "changed fixture registration");
    await assert.rejects(recover(stamp), /could not be verified/);
    await writeFile(entry, bytes);
    const home = await recover(stamp);
    assert.equal(await recover(stamp), home, "a lost registration response returns the same host");
    assert.deepEqual(await f.events(), before);
    return home;
}

async function verifyShortcuts(f, home) {
    return promisify(execFile)(path.join(home, "WIRE.exe"), ["verify-shortcuts"], { env: f.env, windowsHide: true, timeout: 10000 })
        .then(() => 0, error => { if (typeof error.code === "number") return error.code; throw error; });
}

async function withTestHost(f, home, read, { background = false, health = false } = {}) {
    const exe = path.join(home, "WIRE.exe");
    const options = { cwd:f.root, env:f.env, windowsHide:true };
    const child = background
        ? spawn(process.execPath, [path.join(home,"background.mjs"),home], { ...options, stdio:"ignore" })
        : spawn(exe, ["start-quiet"], { ...options, stdio:"ignore" });
    const done = new Promise(resolve => child.once("exit", resolve));
    try {
        const status = await eventually(() => child.exitCode !== null ? null : health
            ? fetch(f.url + "health").then(response => response.json()) : request(f.url,"status"),
            value => child.exitCode !== null || (health ? value?.build : value?.installed));
        if (child.exitCode !== null) assert.fail(await readFile(path.join(home,"last-error.txt"),"utf8"));
        await read(status,child,done);
    } finally {
        if (child.exitCode === null && child.signalCode === null) {
            await promisify(execFile)(exe, ["stop-quiet"], { ...options, timeout:100000 });
            assert.equal(await done,0);
        }
    }
}

activationTest("test mode fences the installed and original launchers before the new writer starts", { skip: process.platform !== "win32", timeout: 240000 }, async t => {
    const f = await settledRelease(t);
    const before = await f.events();
    const original = await registerWindowsHost(f), installed = await registerWindowsHost(f, "--start-installed");
    const version = "1.0.2-test.1", channel = "plugin-test-v1.0.2";
    const missing = path.join(f.root, ".git", "missing-stop");
    await writeFile(missing, "");
    await assert.rejects(installTestHost(f, version, "b".repeat(40)), /Missing Stop WIRE/);
    await rm(missing);
    const unreadable = path.join(f.root, ".git", "no-inventory");
    await writeFile(unreadable, "");
    await assert.rejects(installTestHost(f, version, "b".repeat(40)), /Cannot read shortcut locations/);
    await rm(unreadable);
    const lease = path.join(f.store, "collector.lock");
    await writeFile(lease, "fixture owner", { flag: "wx" });
    await assert.rejects(installTestHost(f, version, "b".repeat(40)), /not released the data folder/);
    assert.equal(await readFile(lease, "utf8"), "fixture owner");
    await rm(lease);
    const incompatible = await stampTest(f,channel,version,{ incompatible:true });
    await assert.rejects(installTestHost(f, version, incompatible), /changes the store, launcher or adapter contract/);
    const stamp = await stampTest(f, channel, version), host = f.git(f.origin,"rev-parse",`${stamp}^`);
    await assert.rejects(installTestHost(f,version,incompatible),/does not match the selected commit/);
    await assert.rejects(installTestHost({...f,port:f.port+1},version,stamp),/clean stop/);
    await assert.rejects(installTestHost(f,"1.0.1-test.2",stamp),/newer test build/);
    const home = await resumeInterruptedEnrollment(f, version, stamp);
    for (const stale of [original, installed]) {
        await assert.rejects(promisify(execFile)(path.join(stale, "WIRE.exe"), ["start-quiet"],
            { env: f.env, windowsHide: true, timeout: 15000 }), error => error.code === 1);
        assert.match(await readFile(path.join(stale, "last-error.txt"), "utf8"), /not compatible|settled installed release/);
    }
    await assertRefused(f.launch({ installed:true, port:f.port }), /settled installed release/);
    await assertRefused(f.launch({ port:f.port }), /not compatible/);
    assert.deepEqual(await f.events(),before);
    await withTestHost(f,home,async status=>{
        assert.equal(status.installed,host);
        assert.equal(status.installedRelease,null);
        assert.equal(status.packageVersion,version);
        assert.equal(await verifyShortcuts(f, home), 1);
        assert.equal((await request(f.url,"check")).candidate,null);
        assert.ok((await request(f.url,"auto-apply-v1",{candidate:f.stable})).error);
        await assert.rejects(installTestHost(f,version,stamp),/already has a launcher/);
    });
    await assert.rejects(installTestHost(f,version,stamp),/newer test build/);
    const next = "1.0.2-test.2", second = await stampTest(f,channel,next,{previous:host});
    const secondHost = f.git(f.origin,"rev-parse",`${second}^`), secondHome = await resumeInterruptedEnrollment(f, next, second);
    const refuse = await promisify(execFile)(path.join(home,"WIRE.exe"),["start-quiet"],{env:f.env,windowsHide:true}).catch(e=>e);
    assert.equal(refuse.code,1);
    assert.match(await readFile(path.join(home,"last-error.txt"),"utf8"),/does not match/);
    const verifiedExe = path.join(secondHome, "WIRE.exe");
    await writeFile(path.join(f.root, ".git", "fixture-links"), "stop");
    await withTestHost(f, secondHome, async () => {
        await eventually(() => verifyShortcuts(f, secondHome), code => code === 3);
    });
    await writeFile(path.join(f.root, ".git", "fixture-links"), verifiedExe);
    await withTestHost(f,secondHome,async () => {
        await eventually(() => verifyShortcuts(f, secondHome), code => code === 0);
    });
    assert.equal(await verifyShortcuts(f, secondHome), 1, "a closed generation cannot attest to a later restart");
    await withTestHost(f,secondHome,async status=>{
        assert.equal(status.installed,secondHost);
        assert.equal(status.packageVersion,next);
        f.git(f.origin,"merge","--ff-only",secondHost);
        const release = await f.commit("forward stable");
        f.git(f.origin,"tag","v1.0.2",release);
        await f.offer(release,"v1.0.2");
        const offer = await request(f.url,"check");
        assert.equal(offer.candidate,release);
        assert.equal(offer.installedRelease,null);
        assert.ok((await request(f.url,"auto-apply-v1",{candidate:release})).error);
        assert.equal((await request(f.url,"apply",{candidate:release})).phase,"preparing");
        const promoted = await phase(f.url,"current",90000);
        assert.equal(promoted.installed,release);
        assert.equal(promoted.installedRelease.tag,"v1.0.2");
        assert.equal(promoted.testVersion,undefined);
    },{background:true});
    await withTestHost(f,secondHome,async status=>assert.equal(status.installedRelease.tag,"v1.0.2"));
    const ordinary = f.launch({ installed:true,port:f.port });
    assert.equal(await ordinary.ready(),f.url);
    assert.equal((await request(f.url,"status")).installedRelease.tag,"v1.0.2");
    await stop(ordinary);
    assert.ok(!(await f.events()).slice(before.length).some(e=>e.build===f.stable));
    assert.equal(await readFile(path.join(f.store,"evidence"),"utf8"),"invented preserved bytes");
});

test("an interrupted test promotion resumes the compatible test slot without replay or downgrade", { skip: process.platform !== "win32", timeout: 120000 }, async t => {
    const f = await settledRelease(t), version = "1.0.2-test.1";
    const stamp = await stampTest(f, "plugin-test-v1.0.2", version);
    const home = await installTestHost(f, version, stamp), host = f.git(f.origin, "rev-parse", `${stamp}^`);
    f.git(f.origin, "merge", "--ff-only", host);
    const stable = await f.commit("hold");
    f.git(f.origin, "tag", "v1.0.2", stable);
    await f.offer(stable, "v1.0.2");
    const before = (await f.events()).length;
    await withTestHost(f, home, async (status, child, done) => {
        assert.equal(status.installed, host);
        assert.equal((await request(f.url, "check")).candidate, stable);
        assert.equal((await request(f.url, "apply", { candidate: stable })).phase, "preparing");
        await eventually(f.events, rows => rows.at(-1).event === "health-pending");
        assert.ok(child.kill("SIGKILL"));
        await done;
        assert.equal(child.signalCode, "SIGKILL");
        await eventually(f.events, rows => rows.at(-1).event === "close");
    }, { background: true });
    await assertRefused(f.launch({ installed: true, port: f.port }), /settled installed release/);
    await assertRefused(f.launch({ port: f.port }), /not compatible/);
    await withTestHost(f, home, async status => {
        assert.equal(status.installed, host);
        assert.match(status.message, /interrupted/);
        assert.equal(status.candidate, null);
    });
    assert.deepEqual((await f.events()).slice(before).filter(row => row.event === "start").map(row => row.build), [host, stable, host]);
});

test("test mode resumes the selected writer after a crash and keeps scoped removal on reopen", { skip: process.platform !== "win32", timeout: 120000 }, async t => {
    const f = await settledRelease(t), context = { dataDir: f.store };
    const version = "1.0.2-test.1", stamp = await stampTest(f, "plugin-test-v1.0.2", version, { realStore: true });
    const home = await installTestHost(f, version, stamp), host = f.git(f.origin, "rev-parse", `${stamp}^`);
    const partial = interaction("open"), other = interaction("unselected");
    other.sourceSessionId = "cli-windows.55555555-5555-4555-8555-555555555555";
    other.sourceOrigin = "cli-windows";
    partial.requestEfforts = [{ first: true, apiCallId: "partial-request", receiptId: "partial-receipt", at: partial.capturedAt,
        model: "gpt-6.1-sol", effort: { status: "recorded", value: "medium" }, linkedToolStarts: [partial.toolCalls[0].startEventId] }];
    await replaceEvidence(context, () => ({ records: [partial, other], importCoverage: null }));
    await sessionStorage(context).write({ ...initialSessionState(), wire: "signed-in" });
    const before = await loadBoardState(context);
    const snapshot = async () => {
        const origin = new URL(f.url).origin;
        const headers = { Origin: origin, "Content-Type": "application/json", "X-Wire-Session-Protocol": "1" };
        const post = async route => {
            const response = await fetch(origin + route, { method: "POST", headers, body: "{}" });
            assert.equal(response.status, 200, route);
            return response.json();
        };
        headers["X-Board-Capability"] = (await post("/api/session")).capability;
        try { return (await post("/api/snapshot")).scenarios; }
        finally { await post("/api/session/release"); }
    };
    const check = async status => {
        assert.equal(status.build, host);
        const item = (await snapshot()).find(row => row.scenarioId === "open");
        assert.equal(item.runFactsReading.requestEffort.first.effort, "medium");
        assert.equal(item.runFactsReading.requestEffort.partial, true);
        assert.doesNotMatch(JSON.stringify(item), /requestEfforts|partial-request|partial-receipt/);
    };
    await withTestHost(f, home, async (status, child, done) => {
        await check(status);
        const owner = async dir => JSON.parse(await readFile(path.join(f.store, dir, "collector.lock"), "utf8")).pid;
        const writer = await owner(".");
        assert.equal(writer, await owner("microsoft-session"));
        assert.ok(writer > 0 && writer !== process.pid && writer !== child.pid);
        process.kill(writer, "SIGKILL");
        assert.notEqual(await done, 0);
    }, { health: true });
    await assertRefused(f.launch({ installed: true, port: f.port }), /settled installed release/);
    await assertRefused(f.launch({ port: f.port }), /not compatible/);
    await withTestHost(f, home, check, { health: true });
    assert.deepEqual((await loadBoardState(context)).evidence, before.evidence);
    const deletion = createDeletionController(context);
    const preview = await deletion.preview("panel", { scope: "all", origins: ["app"], timeContext: { timeZone: "UTC", locale: "en-US" } });
    await deletion.confirm("panel", { operationId: preview.operationId, confirmed: true });
    await withTestHost(f, home, async status => {
        assert.equal(status.build, host);
        assert.deepEqual((await snapshot()).map(row => row.scenarioId), ["unselected"]);
    }, { health: true });
    assert.deepEqual((await loadBoardState(context)).evidence, before.evidence.filter(r => r.scenarioId === "unselected"));
});

// The Copilot panel and the WIRE agent both start WIRE through the plugin's launcher.ensure(); the Start WIRE shortcut runs the
// same WIRE.exe Start() without start-quiet. Only Windows' WMI detachment is replaced, so the start keeps the disposable environment.
test("after a restart cuts off the whole host, and after Stop WIRE, the plugin's start reopens the same Windows host", { skip: process.platform !== "win32", timeout: 180000 }, async t => {
    const { createFindWire, createLauncher } = await import("../../plugin/com.github.copilot/extensions/wire/wire-launcher.mjs");
    const { locateWire } = await import("../../plugin/com.github.copilot/extensions/wire/wire-locate.mjs");
    const f = await settledRelease(t), context = { dataDir: f.store };
    const version = "1.0.2-test.1", stamp = await stampTest(f, "plugin-test-v1.0.2", version, { realStore: true });
    const home = await installTestHost(f, version, stamp), host = f.git(f.origin, "rev-parse", `${stamp}^`);
    await replaceEvidence(context, () => ({ records: [interaction("kept")], importCoverage: null }));
    const before = await loadBoardState(context);
    const appData = async () => ({ windows: f.env.LOCALAPPDATA, local: f.env.LOCALAPPDATA });
    const noWsl = async () => { throw Error("no WSL in this fixture"); };
    const where = () => locateWire({ env: { WIRE_PORT: String(f.port) }, appData, wsl: false, exec: noWsl });
    const started = [];
    const launch = async commandLine => {
        const [, exe, rest] = /^"([^"]+)"\s*(.*)$/.exec(commandLine);
        const child = spawn(exe, rest ? rest.split(" ") : [], { cwd: f.root, env: f.env, windowsHide: true, stdio: "ignore" });
        started.push({ commandLine, child, done: new Promise(resolve => child.once("exit", resolve)) });
    };
    const plugin = () => createLauncher({ port: f.port, appData, launch, locate: where, wsl: async () => false, warn: () => {},
        relink: async () => ({ alreadyCorrect: true }), findWire: createFindWire({ where, fetchImpl: fetch, appData }) });
    const exe = path.join(home, "WIRE.exe");
    const ready = async () => {
        const result = await plugin().ensure();
        assert.equal(result.stage, "ready", JSON.stringify(result));
        assert.equal(result.url, f.url);
        assert.equal((await (await fetch(f.url + "health")).json()).build, host);
        assert.equal(started.at(-1).commandLine, `"${exe}" start-quiet`, "the plugin starts the enrolled host quietly, never another launcher");
    };
    try {
        await ready();
        // A restart: WIRE.exe, its launcher and the writer all vanish at once. Nothing records a clean close.
        const writer = JSON.parse(await readFile(path.join(f.store, "collector.lock"), "utf8")).pid;
        await promisify(execFile)("taskkill.exe", ["/PID", String(started[0].child.pid), "/T", "/F"], { windowsHide: true }).catch(() => {});
        try { process.kill(writer, "SIGKILL"); } catch {}
        await started[0].done;
        await eventually(() => fetch(f.url + "health").then(() => false, () => true), gone => gone);
        // A recovery that refuses says its own reason and next step, not a generic "last time" line.
        const index = path.join(f.store, "collector", "index.json"), kept = await readFile(index, "utf8").catch(() => null);
        await mkdir(path.dirname(index), { recursive: true });
        await writeFile(index, JSON.stringify({ ...(kept && JSON.parse(kept)), completionReferenceMaintenance: { phase: "pending" } }));
        const refused = await plugin().ensure();
        assert.equal(refused.stage, "failed", JSON.stringify(refused));
        assert.match(refused.message, /: a saved file, sign-in or other change from before the stop is unfinished\. Nothing was changed\./);
        await started[1].done;
        if (kept === null) await rm(index); else await writeFile(index, kept);
        await ready();
        assert.equal(started.length, 3);
        assert.deepEqual((await loadBoardState(context)).evidence, before.evidence, "reopening after the cutoff keeps the saved activity");
        // Stop WIRE (the shortcut passes stop; stop-quiet runs the same Stop() without a dialog), then the next question or panel open starts it again.
        await promisify(execFile)(exe, ["stop-quiet"], { env: f.env, windowsHide: true, timeout: 100000 });
        assert.equal(await started[2].done, 0);
        // The reopening went through restart recovery for the cut-off child, then closed cleanly.
        const { DatabaseSync } = await import("node:sqlite");
        const journal = new DatabaseSync(path.join(f.root, ".git", "wire-updates", "child.sqlite"), { readOnly: true });
        try {
            const rows = journal.prepare("SELECT key, value FROM kv").all().map(row => [row.key, JSON.parse(row.value)]);
            assert.equal(rows.filter(([key]) => key.startsWith("interrupted:")).length, 1, JSON.stringify(rows));
            assert.equal(rows.find(([key]) => key === "child")[1].state, "closed");
        } finally { journal.close(); }
        await ready();
        assert.equal(started.length, 4);
        assert.deepEqual((await loadBoardState(context)).evidence, before.evidence);
    } finally {
        if (started.some(run => run.child.exitCode === null)) {
            await promisify(execFile)(exe, ["stop-quiet"], { env: f.env, windowsHide: true, timeout: 100000 }).catch(() => {});
            for (const run of started) if (run.child.exitCode === null) run.child.kill();
            await Promise.all(started.map(run => run.done));
        }
    }
});
activationTest("a development operator starts only the selected official main tip after the original clean stop", { timeout: 300000 }, async t => {
    const native = process.platform === "win32";
    const f = await fixture(t, undefined, false, true), occupied = f.store + "-occupied";
    await mkdir(occupied); await writeFile(path.join(occupied, "existing-report"), "from another installation");
    await assertRefused(f.launch({ development: true, dataDir: occupied }), /existing store cannot be adopted/i);
    const initial = f.launch({ development: true }), url = await initial.ready(), port = Number(new URL(url).port);
    await writeFile(path.join(f.store, "evidence"), "invented preserved bytes");
    await request(url, "preferences", { enabled: false });
    const stale = await f.commit("first main push"), selectedMain = await f.commit("approved main push");
    await stop(initial);
    await assertRefused(f.launch({ selectedMain: stale, port }), /selected.*not.*official main/i);
    await assertRefused(f.launch({ selectedMain, port, dataDir: occupied }), /original enrolled development store/i);
    assert.equal(existsSync(f.stageLog), false);
    const ordinary = f.launch({ port });
    assert.equal(await ordinary.ready(), url);
    assert.equal((await request(url, "status")).installed, f.original);
    await stop(ordinary);
    let close;
    try {
        if (native) {
            // WIRE.exe waits for its launcher without a deadline and allows Stop 90 s, so these limits only catch a hang. A parallel
            // suite can slow the real Windows launcher (csc.exe, Git, two Node.js processes) well past what it takes alone.
            const options = { cwd: f.root, env: f.env, windowsHide: true, timeout: 120000 };
            const run = (file, args) => promisify(execFile)(file, args, options);
            const { stdout } = await run(process.execPath, [path.join(project, "scripts", "windows-host", "install.mjs"),
                "--development-main", "--installation", f.root, "--data-dir", f.store, "--port", String(port)]);
            const exe = stdout.trim(), gui = spawn(exe, ["start-main", selectedMain], { ...options, timeout: 0, stdio: "ignore" });
            const ended = new Promise(resolve => gui.once("exit", resolve));
            const ps = path.join(process.env.SystemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
            try {
                // With the fixture profile, Windows PowerShell saves its module analysis cache
                // relative to its working directory; the observer must never dirty the checkout.
                await promisify(execFile)(ps, ["-NoProfile", "-NonInteractive", "-File", path.join(project, "tests", "release", "windows-host-readiness.ps1"),
                    "-OwnerPid", String(gui.pid), "-HostDirectory", path.dirname(exe), "-DeadlineMs", String(Date.now() + 150000)],
                    { ...options, cwd: path.dirname(f.root), timeout: 160000 });
            } catch (error) {
                // This PID is the fixture's own GUI, possibly showing a refusal dialog;
                // releasing its pipe also requests a clean stop of its own bridge.
                if (gui.exitCode === null) gui.kill();
                await ended;
                throw error;
            }
            close = async () => { await run(exe, ["stop"]); assert.equal(await ended, 0); };
        } else {
            const selected = f.launch({ selectedMain, port });
            close = () => stop(selected);
            assert.equal(await selected.ready(), url);
        }
        const health = await (await fetch(url + "health")).json();
        assert.equal(health.build, selectedMain);
        assert.equal((await fetch(new URL(health.clientEntry, url))).status, 200);
        const status = await request(url, "status");
        assert.equal(status.phase, "current"); assert.equal(status.installed, selectedMain); assert.equal(status.automatic, false);
        assert.equal(await readFile(path.join(f.store, "evidence"), "utf8"), "invented preserved bytes");
    } finally { await close?.(); }
    await f.commit("unselected later push");
    const retained = f.launch({ port });
    assert.equal(await retained.ready(), url);
    assert.equal((await request(url, "status")).installed, selectedMain);
    await stop(retained);
    assert.equal(f.git(f.root, "rev-parse", "HEAD"), f.original);
});

activationTest("first public identity uses the checked commit, then a lower or reused public version cannot replace it", async t => {
    const f = await fixture(t, undefined, true), app = f.launch(), url = await app.ready();
    await f.offer(f.original, "v0.1.0");
    const first = await request(url, "check");
    assert.equal(first.candidate, null);
    assert.equal(first.installedRelease.tag, "v0.1.0");
    const next = await f.commit("newer-source");
    for (const tag of ["v0.0.9", "v0.1.0"]) {
        await f.offer(next, tag);
        const check = await request(url, "check");
        assert.equal(check.phase, "error"); assert.match(check.message, /not newer than.*v0\.1\.0/);
        assert.equal(check.installedRelease.commit, f.original);
        assert.ok((await request(url, "apply", {candidate:next})).error);
    }
    await f.offer(next, "v0.1.2");
    const forward = await request(url, "check");
    assert.equal(forward.candidate, next);
    assert.equal(forward.availableRelease.tag, "v0.1.2");
    assert.equal((await f.events()).length, 1, "no restart");
    await stop(app);
});

activationTest("a failed automatic stage cannot replay after a fresh check or launcher restart", async t => {
    const f = await fixture(t, undefined, true), app = f.launch(), url = await app.ready();
    const candidate = await f.commit("offered");
    const attempt = {candidate, operation:"00000000-0000-4000-8000-000000000001"};
    await f.offer(candidate, "v1.0.1");
    const checked = await request(url, "check");
    assert.equal(checked.automatic, true); assert.equal(checked.installWhenSafeV1, false);
    assert.ok((await request(url, "auto-apply-v1", attempt)).error);
    assert.equal(existsSync(f.stageLog), false);
    assert.equal((await request(url, "install-preference-v1", { enabled:true })).installWhenSafeV1, true);
    assert.equal((await request(url, "auto-apply-v1", attempt)).phase, "preparing");
    // This fixture's main-channel stage cannot match its simulated release fingerprint.
    assert.match((await phase(url, "error")).message, /changed/);
    assert.equal((await request(url, "check")).autoAttempted, true);
    const stagedOnce = await readFile(f.stageLog, "utf8");
    assert.ok((await request(url, "auto-apply-v1", attempt)).error);
    await stop(app);
    const again = f.launch(), address = await again.ready();
    assert.equal((await request(address, "check")).autoAttempted, true);
    assert.ok((await request(address, "auto-apply-v1", attempt)).error);
    assert.equal(await readFile(f.stageLog, "utf8"), stagedOnce);
    assert.equal((await request(address, "preferences", {enabled:false})).installWhenSafeV1, false);
    assert.equal((await request(address, "preferences", {enabled:true})).installWhenSafeV1, false);
    await stop(again);
});

activationTest("special modes cannot bypass an active slot or an unresolved original child", { timeout: 90000 }, async t => {
    const args = ["--verified-record-recovery"];
    for (const transition of ["crash", "update"]) {
        const f = await fixture(t), app = f.launch(), url = await app.ready();
        if (transition === "crash") {
            await fetch(url + "crash").catch(() => {}); await app.done;
        } else {
            const candidate = await f.commit("next");
            assert.equal((await request(url, "check")).candidate, candidate);
            await request(url, "apply", { candidate }); await phase(url, "current"); await stop(app);
        }
        const dataDir = f.store + "-special"; await mkdir(dataDir);
        await assertRefused(f.launch({ args, dataDir }), transition === "crash" ? /can't confirm its data is safe to reopen/ : /active build|active slot/);
        assert.equal(existsSync(path.join(dataDir, "events")), false);
    }
});

activationTest("owned replacement retains a single writer, port, settings and original checkout; unknown child close cannot restart", { timeout: 90000 }, async t => {
    const f = await fixture(t), app = f.launch(), url = await app.ready();
    const initial = await request(url, "status");
    assert.equal(initial.automatic, true);
    assert.equal(initial.lastChecked, null);
    const competing = f.launch();
    assert.equal((await competing.done).code, 1);
    assert.match(competing.stderr, /already has a launcher/);
    let candidate = await f.commit("next");
    const [a,b] = await Promise.all([request(url, "auto-check"), request(url, "auto-check")]);
    assert.equal(a.candidate, candidate); assert.equal(b.lastChecked, a.lastChecked);
    assert.equal((await request(url, "dismiss", { candidate })).dismissed, candidate);
    assert.equal((await request(url, "preferences", { enabled: false })).automatic, false);
    await writeFile(path.join(f.store, "busy"), "");
    assert.equal((await request(url, "apply", { candidate })).phase, "preparing");
    assert.match((await phase(url, "error")).message, /busy/);
    assert.equal((await f.events()).length, 1);
    await rm(path.join(f.store, "busy"));
    let rechecked = await request(url, "check");
    assert.equal(rechecked.candidate, candidate);
    // With protocol v0, the old SHA is no longer advertised after this docs-only advance.
    f.git(f.root, "config", "--global", "protocol.version", "0");
    await writeFile(path.join(f.origin, "README.md"), "Revised instructions.");
    f.git(f.origin, "add", "README.md"); f.git(f.origin, "commit", "-qm", "Docs after the offer");
    assert.equal((await request(url, "apply", { candidate })).phase, "preparing");
    assert.match((await phase(url,"error")).message,/update changed/);
    rechecked = await request(url,"check");
    candidate = f.git(f.origin,"rev-parse","HEAD");
    assert.equal(rechecked.candidate,candidate);
    assert.equal((await request(url,"apply",{candidate})).phase,"preparing");
    // This wait spans a real git fetch, npm ci, build and child restart, not a product deadline, so it may use
    // the rest of this test's own 90 s budget; a busy machine slows that work well past 30 s.
    const status = await phase(url, "current", 90000);
    assert.equal(status.installed, candidate);
    assert.equal(status.automatic, false);
    assert.equal(status.lastChecked, rechecked.lastChecked);
    const health = await (await fetch(url + "health")).json();
    assert.equal(health.build, candidate); assert.equal(health.clientEntry, status.clientEntry);
    assert.equal(f.git(f.root, "rev-parse", "HEAD"), f.original);
    assert.equal(f.git(f.root, "status", "--porcelain"), "");
    assert.deepEqual((await f.events()).map(e => [e.event,e.build]), [["start",f.original],["close",f.original],["start",candidate]]);
    assert.equal(await readFile(path.join(f.store, "evidence"), "utf8"), "invented preserved bytes");
    await stop(app);
    const again = f.launch({ npm: true }), againURL = await again.ready();
    assert.equal((await request(againURL, "status")).installed, candidate);
    await fetch(againURL + "crash").catch(() => {});
    assert.notEqual((await again.done).code, 0);
    const refused = f.launch();
    assert.equal((await refused.done).code, 1); assert.match(refused.stderr, /can't confirm its data is safe to reopen/);
});

activationTest("changed app content or incompatible store protocol requires a new decision; unhealthy candidate rolls back safely", { timeout: 90000 }, async t => {
    const f = await fixture(t), app = f.launch(), url = await app.ready();
    const first = await f.commit("next");
    assert.equal((await request(url, "check")).candidate, first);
    const bad = await f.commit("bad");
    assert.equal((await request(url, "apply", { candidate: first })).phase, "preparing");
    assert.match((await phase(url, "error")).message, /changed/);
    assert.equal((await f.events()).length, 1);
    assert.equal((await request(url, "check")).candidate, bad);
    assert.equal((await request(url, "apply", { candidate: bad })).phase, "preparing");
    const rollback = await phase(url, "error");
    assert.match(rollback.message, /previous compatible build is running/);
    assert.deepEqual((await f.events()).map(e => [e.event,e.build]),
        [["start",f.original],["close",f.original],["start",bad],["close",bad],["start",f.original]]);
    const breaking = await f.commit("new protocol", true);
    assert.equal((await request(url, "check")).candidate, breaking);
    assert.equal((await request(url, "apply", { candidate: breaking })).phase, "preparing");
    assert.match((await phase(url, "error")).message, /contract|manual/);
    await assert.rejects(awaitCandidateEvent(f, app, url, breaking, "touched-store"),
        error => /did not reach touched-store/.test(error.message) && /stageMain: .*contract/.test(error.message));
    assert.equal((await f.events()).length, 5);
    await stop(app);
});

activationTest("a candidate that touches storage and fails before returning a runtime cannot authorize rollback", { timeout: 90000 }, async t => {
    const f = await fixture(t), app = f.launch(), url = await app.ready(), candidate = await f.commit("partial-init");
    assert.equal((await request(url, "check")).candidate, candidate);
    await request(url, "apply", { candidate });
    await awaitCandidateEvent(f, app, url, candidate, "touched-store");
    await eventually(async () => ({ exit: app.exit, events: await f.events() }), v => v.exit || v.events.length > 3);
    assert.deepEqual((await f.events()).map(e => e.event), ["start", "close", "touched-store"]);
    assert.equal((await app.done).code, 1);
    await assertRefused(f.launch(), /can't confirm its data is safe to reopen/);
});

activationTest("a writer that fails while WIRE starts is reported as this start's failure, with its reason, never as last time", { timeout: 90000 }, async t => {
    const f = await fixture(t), app = f.launch(), url = await app.ready(), port = Number(new URL(url).port);
    await stop(app);
    await f.commit("partial-init");
    f.git(f.root, "pull", "--quiet", "--ff-only");
    const failed = f.launch({ port });
    await assertRefused(failed, /could not start/i);
    assert.equal(failed.stderr.trim().split(/\r?\n/).at(-1), "WIRE could not start. Check the private data directory, source configuration and runtime installation.",
        "the launcher's last line, the one WIRE.exe shows, is the writer's own reason");
    assert.doesNotMatch(failed.stderr, /last time/);
    // The record stays unconfirmed: the next start still checks before reopening.
    await assertRefused(f.launch({ port }), /can't confirm its data is safe to reopen/);
});

activationTest("a default store is pinned from the first child even when the staged build selects a different default", { timeout: 90000 }, async t => {
    const f = await fixture(t), selected = path.join(path.dirname(f.store), "WorkIQEvidence", "data");
    assert.equal(existsSync(selected), false);
    const app = f.launch({ dataDir: null }), url = await app.ready();
    const observed = () => fetch(url + "fixture-store").then(r => r.json());
    assert.deepEqual(await observed(), { dataDir: selected, pinned: selected });
    const paths = path.join(f.origin, "lib", "paths.mjs");
    await writeFile(paths, (await readFile(paths, "utf8")).replace('"WorkIQEvidence", "data"', '"other-default", "data"'));
    const candidate = await f.commit("changed-default");
    assert.equal((await request(url, "check")).candidate, candidate);
    await request(url, "apply", { candidate }); assert.equal((await phase(url, "current")).installed, candidate);
    assert.deepEqual(await observed(), { dataDir: selected, pinned: selected });
    assert.equal(existsSync(path.join(path.dirname(f.store), "other-default")), false);
    await stop(app);
});

test("standalone Linux and macOS disclose manual mode and reject Apply in the launcher, not just the browser", { timeout: 90000 }, async t => {
    for (const host of [["linux", "6.15.0-generic"], ["darwin", "24.6.0"]]) {
        const f = await fixture(t, host), app = f.launch(), url = await app.ready(), candidate = await f.commit("never-activate");
        const status = await request(url, "status");
        assert.equal(status.phase, "manual"); assert.equal(status.supported, false); assert.equal(status.automatic, false);
        assert.match(status.message, /Windows and WSL only/);
        assert.deepEqual(await request(url, "check"), status);
        assert.deepEqual(await request(url, "apply", { candidate }), status);
        assert.deepEqual((await f.events()).map(e => e.event), ["start"]);
        await stop(app);
    }
});

activationTest("opening coalesces checks; an offline check preserves the last successful result and cannot authorize apply", { timeout: 90000 }, async t => {
    const f = await fixture(t), app = f.launch(), url = await app.ready(), first = await f.commit("next");
    const checked = await request(url, "auto-check");
    assert.equal(checked.candidate, first);
    const second = await f.commit("later");
    assert.equal((await request(url, "auto-check")).candidate, first);
    await stop(app);
    const reopened = f.launch(), nextURL = await reopened.ready();
    const recent = await request(nextURL, "auto-check");
    assert.equal(recent.candidate, second); assert.ok(recent.lastChecked > checked.lastChecked);
    await rename(f.origin, f.origin + "-offline");
    const offline = await request(nextURL, "check");
    assert.equal(offline.phase, "error"); assert.equal(offline.candidate, second); assert.equal(offline.lastChecked, recent.lastChecked);
    assert.ok((await request(nextURL, "apply", { candidate: second })).error);
    await stop(reopened);
});

activationTest("interrupted activation requires the same store, recovers prior build and ephemeral port, and does not replay apply", { timeout: 90000 }, async t => {
    const f = await fixture(t), app = f.launch(), url = await app.ready();
    const candidate = await f.commit("hold");
    assert.equal((await request(url, "check")).candidate, candidate);
    assert.equal((await request(url, "apply", { candidate })).phase, "preparing");
    await awaitCandidateEvent(f, app, url, candidate, "health-pending");
    app.child.kill("SIGKILL"); await app.done;
    await eventually(f.events, rows => rows.at(-1).event === "close");
    const wrong = f.launch({ dataDir: f.store + "-other" });
    assert.equal((await wrong.done).code, 1);
    assert.match(wrong.stderr, /original port and data folder/);
    const resumed = f.launch();
    assert.equal(await resumed.ready(), url);
    const status = await request(url, "status");
    assert.equal(status.installed, f.original); assert.match(status.message, /interrupted/);
    assert.deepEqual((await f.events()).map(e => e.event), ["start","close","start","health-pending","close","start"]);
    await stop(resumed);
});

test("a writer lease from before this computer last started proves its writer is gone, even when its PID now runs something else", async t => {
    const { collectorHostIdentity, withReviewedCollectorClaims } = await import("../../lib/collector-io.mjs");
    const { randomUUID } = await import("node:crypto");
    const { utimes } = await import("node:fs/promises");
    const dir = await mkdtemp(path.join(tmpdir(), "wire-lease-"));
    t.after(() => rm(dir, { recursive: true, force: true }));
    const lock = path.join(dir, "collector.lock"), host = await collectorHostIdentity();
    // This test's own PID stands in for an unrelated process that reused the old writer's PID.
    const lease = owner => writeFile(lock, JSON.stringify({ pid: process.pid, token: randomUUID(), host: owner }));
    const reserve = () => withReviewedCollectorClaims(claim => claim(dir, process.pid, owner => owner.pid), { bootedAt: Date.now() - 60000 });
    await lease(host);
    await assert.rejects(reserve(), /live or its PID has been reused/, "a lease from this boot still refuses a live PID");
    const before = (Date.now() - 3600000) / 1000;
    await utimes(lock, before, before);
    assert.equal(await reserve(), process.pid, "a lease from before the restart is admitted");
    await lease({ ...host, machine: "0".repeat(64) });
    await utimes(lock, before, before);
    await assert.rejects(reserve(), /host does not match/, "another computer's lease never is");
});
