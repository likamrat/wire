import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { DatabaseSync } from "node:sqlite";
import path from "node:path";
import { readSourceModelCatalog, readSourceProfileProjection, unavailableSourceProfile } from "../../lib/source-profile.mjs";
import { readSourceMetadata } from "../../lib/source-reader.mjs";
import { metadataReadVersion, SOURCE_METADATA_READER_VERSION } from "../../lib/source-metadata.mjs";
import { createGitHubProfile } from "../../lib/github-profile.mjs";
import { createProfileSource, profilePNG, profileWorkspaceId } from "./source-profile-fixture.mjs";
import { privateFixture } from "../support/helpers.mjs";

async function fixture(t) {
    const cleanups = [], { root, context } = await privateFixture({ after: work => cleanups.push(work) });
    const source = await createProfileSource(root);
    t.after(async () => { source.db.close(); for (const cleanup of cleanups.reverse()) await cleanup(); });
    return { ...source, root, context };
}

test("model names come from every recorded model list, selected account first; conflicting and nontext names stay absent", async t => {
    const {db,appDbPath}=await fixture(t), key="copilot-available-models-v2";
    const set=(value,name=key)=>db.prepare("INSERT OR REPLACE INTO app_state(key,value) VALUES(?,?)").run(name,JSON.stringify(value));
    const rows=()=>Object.fromEntries(readSourceModelCatalog(appDbPath).entries);
    const root=[{id:"a",name:"Root name"}], scoped=[{id:"a",name:"Workspace name"},{id:"dup",name:"First"},
        {id:"dup",name:"Rival"},{id:"bad",name:{extra:"Do not publish"}},{id:"bad-control",name:"split\nline"}];
    set({accountId:"default",models:root,scopedModels:{workspace:scoped,default:[{id:"a",name:"Other account"},{id:"b",name:"Only elsewhere"}]}});
    assert.deepEqual(rows(),{a:"Workspace name",b:"Only elsewhere"});
    // The open workspace's account lists few models: the default account's list still names the rest.
    set({accountId:"default",models:[...root,{id:"c",name:"Default only"}],scopedModels:{workspace:[{id:"a",name:"Workspace name"}]}});
    assert.deepEqual(rows(),{a:"Workspace name",c:"Default only"});
    db.prepare("UPDATE app_state SET value=? WHERE key='activeWorkspaceId'").run("unknown-workspace");
    db.exec("UPDATE accounts SET is_default=1 WHERE kind='github'");
    assert.deepEqual(rows(),{a:"Workspace name",c:"Default only"},"An unresolved selection still names every model.");
    db.prepare("UPDATE app_state SET value=? WHERE key='activeWorkspaceId'").run(profileWorkspaceId);
    db.exec("UPDATE accounts SET is_default=(id='default')");
    set({accountId:"workspace",models:root});assert.deepEqual(rows(),{a:"Root name"});
    set([{id:"retired",name:"Retired model"},{id:"a",name:"Older name"}],"copilot-available-models");
    set([{id:"cloud",name:"Cloud model"}],"copilot-cloud-available-models-v2");
    assert.deepEqual(rows(),{a:"Root name",cloud:"Cloud model",retired:"Retired model"});
    db.exec("DELETE FROM app_state WHERE key IN ('copilot-available-models','copilot-cloud-available-models-v2')");
    if (process.platform === "win32") {
        const helper=fileURLToPath(new URL("../../scripts/read-copilot-metadata.mjs",import.meta.url));
        const {stdout}=await promisify(execFile)(process.execPath,[helper,appDbPath,"--model-catalog"],{windowsHide:true});
        assert.deepEqual(JSON.parse(stdout).projection,readSourceModelCatalog(appDbPath));
        assert.doesNotMatch(stdout,/settings_json|access_token|avatarUrl|DO-NOT-READ/);
    }
    set({accountId:"workspace",models:root,scopedModels:{workspace:[]}});assert.deepEqual(rows(),{a:"Root name"});
    set({accountId:"workspace",models:Array.from({length:257},(_,i)=>({id:String(i),name:"Excess"}))});assert.deepEqual(rows(),{});
    db.prepare("UPDATE app_state SET value='{' WHERE key=?").run(key);assert.deepEqual(rows(),{});
    db.exec("PRAGMA user_version=156");assert.deepEqual(rows(),{});
});

test("unrelated metadata churn after the actual Windows helper does not withdraw an unchanged profile", {
    skip: process.platform !== "win32",
}, async t => {
    const app = await fixture(t), execute = promisify(execFile), failures = [];
    app.db.exec("PRAGMA journal_mode=WAL; UPDATE projects SET name='Initial WAL state'");
    const helper = fileURLToPath(new URL("../../scripts/read-copilot-metadata.mjs", import.meta.url));
    const files = { databaseFile: () => app.appDbPath, windowsDatabase: app.appDbPath, assertCurrent() {} };
    let churn = false, writes = 0;
    const run = async (command, args, options) => {
        if (command === "wslpath") return { stdout: helper + "\n" };
        assert.equal(command, "node.exe");
        const result = await execute(process.execPath, args, options);
        if (churn) app.db.prepare("UPDATE projects SET name=?").run("Unrelated metadata update " + ++writes);
        return result;
    };
    const profile = createGitHubProfile(app.context, {
        readAppProfile: async () => {
            const started = Date.now();
            try { return await readSourceMetadata(files, { profileOnly: true, run }); }
            catch (error) {
                failures.push({ code: error.code, sourceChange: error.sourceChange, elapsedMs: Date.now() - started });
                throw error;
            }
        },
        fetch: async () => new Response(profilePNG, { headers: { "content-type": "image/png" } }),
    });
    t.after(() => profile.close());
    const initial = await profile.read();
    assert.equal(initial.identity.state, "verified", JSON.stringify({ failures, reason: initial.identity.reason }));
    churn = true;
    const renewed = await profile.read();
    assert.equal(renewed.identity.state, "verified", JSON.stringify({ failures, reason: renewed.identity.reason }));
    assert.equal(renewed.identity.generation, initial.identity.generation);
    assert.equal(renewed.avatar.revision, initial.avatar.revision);
    assert.equal(writes, 4, "Each of the two identity reads uses at most one profile recheck, even with churn after every helper.");
});

for (const changesProfile of [false, true]) test(`native profile transaction distinguishes ${changesProfile ? "selected-profile" : "unrelated"} writes during SQL`, async t => {
    const app = await fixture(t);
    app.db.exec("PRAGMA journal_mode=WAL; UPDATE projects SET name='Initial WAL state'");
    const files = { databaseFile: () => app.appDbPath, windowsDatabase: null, assertCurrent() {} };
    const prepare = DatabaseSync.prototype.prepare;
    let projections = 0;
    t.mock.method(DatabaseSync.prototype, "prepare", function (sql) {
        const statement = prepare.call(this, sql);
        if (sql.startsWith("SELECT id,login,name,host,")) {
            const get = statement.get.bind(statement);
            statement.get = (...args) => {
                const row = get(...args);
                projections++;
                if (changesProfile) app.db.prepare("UPDATE accounts SET name=? WHERE id='workspace'").run("Changed name " + projections);
                else app.db.prepare("UPDATE projects SET name=?").run("Unrelated name " + projections);
                return row;
            };
        }
        return statement;
    });
    if (changesProfile) await assert.rejects(readSourceMetadata(files, { profileOnly: true }),
        { code: "COLLECTION_SOURCE_CHANGED", sourceChange: "profile-read" });
    else {
        const result = await readSourceMetadata(files, { profileOnly: true });
        assert.equal(result.account.name, "Morgan Rivera");
    }
    assert.equal(projections, 2, "Revalidation is bounded to one fresh transaction, not a read-until-quiet loop.");
});

test("profile revalidation rejects removed accounts, unreadable verification and changed source access", async t => {
    const app = await fixture(t);
    const files = { databaseFile: () => app.appDbPath, windowsDatabase: "C:\\synthetic\\data.db", assertCurrent() {} };
    const reply = () => ({ stdout: JSON.stringify({ schemaVersion: SOURCE_METADATA_READER_VERSION, platform: "win32",
        projection: readSourceProfileProjection(app.appDbPath), readVersion: metadataReadVersion(app.appDbPath) }) });
    for (const kind of ["unavailable", "removed-account", "source-access"]) {
        let calls = 0, current = true;
        files.assertCurrent = () => { if (!current) throw Object.assign(new Error("Source access changed"), { code: "source_store_foreign" }); };
        await assert.rejects(readSourceMetadata(files, { profileOnly: true, run: async command => {
            if (command === "wslpath") return { stdout: "C:\\synthetic\\read-copilot-metadata.mjs\n" };
            calls++;
            if (calls === 2 && kind === "unavailable") throw Object.assign(new Error("Reader timed out"), { killed: true });
            const result = reply();
            if (calls === 1) {
                app.db.prepare("UPDATE projects SET name=?").run("Churn for " + kind);
                if (kind === "removed-account") app.db.exec("DELETE FROM accounts WHERE id='workspace'");
                if (kind === "source-access") current = false;
            }
            return result;
        } }), { code: kind === "unavailable" ? "source_reader_unavailable"
            : kind === "source-access" ? "source_store_foreign" : "COLLECTION_SOURCE_CHANGED" });
        assert.ok(calls <= 2);
    }
});

test("matching profile facts cannot conceal a source database replacement between reads", async t => {
    const app = await fixture(t), replacement = await fixture(t);
    let file = app.appDbPath, checks = 0, calls = 0;
    const files = {
        databaseFile: () => file, windowsDatabase: "C:\\synthetic\\data.db",
        assertCurrent() { if (++checks === 3) file = replacement.appDbPath; },
    };
    await assert.rejects(readSourceMetadata(files, { profileOnly: true, run: async command => {
        if (command === "wslpath") return { stdout: "C:\\synthetic\\read-copilot-metadata.mjs\n" };
        calls++;
        const result = { stdout: JSON.stringify({ schemaVersion: SOURCE_METADATA_READER_VERSION, platform: "win32",
            projection: readSourceProfileProjection(file), readVersion: metadataReadVersion(file) }) };
        if (calls === 1) app.db.exec("UPDATE projects SET name='Unrelated churn'");
        return result;
    } }), { code: "COLLECTION_SOURCE_CHANGED", sourceChange: "profile-read" });
    assert.equal(calls, 2);
});

test("desktop profile selection follows the recorded workspace, then GitHub default, then creation order", async t => {
    const app = await fixture(t);
    let profile = readSourceProfileProjection(app.appDbPath);
    assert.equal(profile.selection, "workspace");
    assert.equal(profile.account.login, "synthetic-morgan");
    app.db.exec("UPDATE accounts SET is_default=(id='workspace')");
    assert.equal(readSourceProfileProjection(app.appDbPath).revision, profile.revision, "Unrelated default changes do not replace the workspace profile.");
    app.db.exec("UPDATE accounts SET is_default=(id='default')");
    app.db.exec("DELETE FROM app_state WHERE key='activeWorkspaceId'");
    profile = readSourceProfileProjection(app.appDbPath);
    assert.equal(profile.selection, "default");
    assert.equal(profile.account.login, "riley_managed");
    app.db.exec("UPDATE accounts SET is_default=0");
    profile = readSourceProfileProjection(app.appDbPath);
    assert.equal(profile.selection, "first-github");
    assert.equal(profile.account.login, "riley_managed", "An older Microsoft account never supplies the GitHub avatar.");
    assert.doesNotMatch(JSON.stringify(profile), /DO-NOT|Invented workspace|Invented project|access_token|privateUnrelated/);
    app.db.exec("DELETE FROM accounts WHERE kind='github'");
    assert.equal(readSourceProfileProjection(app.appDbPath).reason, "app-profile-signed-out");
});

test("an offline app avatar keeps only its matching age-bounded cache and still shows missing-image names", async t => {
    const app = await fixture(t);
    let clock = 1000000000000, offline = false;
    const profile = createGitHubProfile(app.context, { now: () => clock,
        readAppProfile: () => readSourceProfileProjection(app.appDbPath),
        fetch: async () => {
            if (offline) throw new Error("Invented offline network");
            return new Response(profilePNG, { headers: { "content-type": "image/png" } });
        } });
    t.after(() => profile.close());
    assert.equal((await profile.read()).avatar.state, "current");
    offline = true; clock += 7 * 60 * 60 * 1000;
    const cached = await profile.read();
    assert.equal(cached.avatar.state, "cached");
    assert.deepEqual(cached.issues, ["avatar-offline"]);
    clock += 8 * 24 * 60 * 60 * 1000;
    assert.equal((await profile.read()).avatar.state, "unavailable");
    app.db.exec("UPDATE accounts SET settings_json='{}' WHERE id='workspace'");
    const missing = await profile.read();
    assert.equal(missing.displayName.value, "Morgan Rivera");
    assert.equal(missing.avatar.reason, "avatar-missing");
    assert.equal(missing.fallback.kind, "initials");
});

test("missing links, conflicting defaults, unsupported schema and malformed profile facts stay unavailable", async t => {
    const app = await fixture(t);
    app.db.exec("DELETE FROM accounts WHERE id='workspace'");
    assert.equal(readSourceProfileProjection(app.appDbPath).reason, "app-account-relink-required");
    app.db.exec("UPDATE projects SET github_account_id=NULL; INSERT INTO project_account_hints VALUES('00000000-0000-4000-8000-000000000082','old','github.com')");
    assert.equal(readSourceProfileProjection(app.appDbPath).reason, "app-account-relink-required");
    app.db.exec("DELETE FROM app_state; UPDATE accounts SET kind='github',is_default=1");
    assert.equal(readSourceProfileProjection(app.appDbPath).reason, "app-profile-selection-ambiguous");
    app.db.exec("DELETE FROM accounts WHERE id='microsoft'; UPDATE accounts SET login='../invalid'");
    assert.throws(() => readSourceProfileProjection(app.appDbPath), { code: "source_metadata_invalid" });
    app.db.exec("PRAGMA user_version=174");
    assert.equal(readSourceProfileProjection(app.appDbPath).reason, "app-profile-schema-unsupported");
});

test("source-native profile reads use the bounded profile-only helper, verify changes and never project history", async t => {
    const app = await fixture(t), calls = [];
    const files = { databaseFile: () => app.appDbPath, windowsDatabase: "C:\\synthetic\\data.db", assertCurrent() {} };
    const run = async (command, args, options) => {
        calls.push({ command, args });
        if (command === "wslpath") return { stdout: "C:\\synthetic\\read-copilot-metadata.mjs\n" };
        assert.deepEqual(args, ["C:\\synthetic\\read-copilot-metadata.mjs", files.windowsDatabase, "--profile"]);
        assert.equal(options.maxBuffer, 16384);
        assert.ok(Object.keys(options.env).every(name => !/TOKEN|COPILOT_HOME|GH_CONFIG/.test(name)));
        return { stdout: JSON.stringify({ schemaVersion: SOURCE_METADATA_READER_VERSION, platform: "win32",
            projection: readSourceProfileProjection(app.appDbPath), readVersion: metadataReadVersion(app.appDbPath) }) };
    };
    const result = await readSourceMetadata(files, { profileOnly: true, run });
    assert.equal(result.account.login, "synthetic-morgan");
    assert.equal(result.roster, undefined);
    assert.deepEqual(calls.map(call => call.command), ["wslpath", "node.exe"]);
    await assert.rejects(readSourceMetadata(files, { profileOnly: true, run: async (...args) => {
        const result = await run(...args);
        if (args[0] === "node.exe") app.db.exec("UPDATE accounts SET name='Changed after read'");
        return result;
    } }), { code: "COLLECTION_SOURCE_CHANGED" });
});

test("app cached avatar bypasses public user lookup, preserves managed login and revokes changed selection images", async t => {
    const app = await fixture(t), requests = [];
    app.db.exec("DELETE FROM app_state");
    const profile = createGitHubProfile(app.context, { readAppProfile: () => readSourceProfileProjection(app.appDbPath),
        fetch: async url => { requests.push(url); assert.match(url, /^https:\/\/avatars\.githubusercontent\.com\/u\/7000[12]/);
            return new Response(profilePNG, { headers: { "content-type": "image/png" } }); } });
    t.after(() => profile.close());
    const first = await profile.read();
    assert.equal(first.identity.login, "riley_managed");
    assert.equal(first.identity.source, "copilot-app-profile");
    assert.equal(first.displayName.source, "copilot-app-profile");
    assert.equal(first.avatar.state, "current");
    assert.equal(requests.length, 1);
    assert.doesNotMatch(JSON.stringify(first), /avatars\.githubusercontent|DO-NOT|workspace|default"/);
    assert.deepEqual((await profile.image(first.avatar.revision)).bytes, profilePNG);
    app.db.exec("UPDATE accounts SET is_default=(id='workspace')");
    const second = await profile.read();
    assert.equal(second.identity.login, "synthetic-morgan");
    await assert.rejects(profile.image(first.avatar.revision), { status: 404 });
    app.db.exec("DELETE FROM accounts WHERE kind='github'");
    assert.equal((await profile.read()).identity.state, "unavailable");
    await assert.rejects(profile.image(second.avatar.revision), { status: 404 });
});

test("source failures, cache restart, source changes during fetch and untrusted avatar URLs remain fenced", async t => {
    const app = await fixture(t);
    const diagnostics = [];
    t.mock.method(console, "warn", (...args) => diagnostics.push(args));
    const source = () => readSourceProfileProjection(app.appDbPath);
    const initial = createGitHubProfile(app.context, { readAppProfile: source,
        fetch: async () => new Response(profilePNG, { headers: { "content-type": "image/png" } }) });
    await initial.read(); await initial.close();
    const cached = createGitHubProfile(app.context, { readAppProfile: source, fetch: () => assert.fail("Fresh matching cache avoids network.") });
    assert.equal((await cached.read()).avatar.state, "current");
    await cached.close();
    const invalid = createGitHubProfile(app.context, { readAppProfile: async () => { throw Object.assign(new Error("PRIVATE SOURCE ERROR"), { code: "source_metadata_unavailable" }); },
        fetch: () => assert.fail("Unavailable source never acquires a photo.") });
    const unavailable = await invalid.read();
    assert.equal(unavailable.identity.state, "unavailable");
    assert.deepEqual(unavailable.issues, ["app-profile-read-failed"]);
    assert.ok(unavailable.refreshAt > Date.now());
    assert.doesNotMatch(JSON.stringify(unavailable), /PRIVATE SOURCE/);
    assert.equal(diagnostics[0][0], "[workiq-profile] source read failed");
    assert.equal(diagnostics[0][1].code, "source_metadata_unavailable");
    assert.ok(diagnostics[0][1].elapsedMs >= 0);
    assert.doesNotMatch(JSON.stringify(diagnostics), /PRIVATE SOURCE|synthetic|avatars|access_token/);
    await invalid.close();
    app.db.exec(`UPDATE accounts SET settings_json='{"avatarUrl":"https://untrusted.example/avatar.png"}' WHERE id='workspace'`);
    const unsafe = createGitHubProfile(app.context, { readAppProfile: source, fetch: () => assert.fail("Untrusted avatar URL must not be fetched.") });
    assert.equal((await unsafe.read()).avatar.reason, "avatar-source-untrusted");
    await unsafe.close();
    const held = Promise.withResolvers(), entered = Promise.withResolvers();
    app.db.exec(`UPDATE accounts SET settings_json='{"avatarUrl":"https://avatars.githubusercontent.com/u/70002?v=5"}' WHERE id='workspace'`);
    let current = true;
    const pending = createGitHubProfile(app.context, { readAppProfile: () => current ? source() : unavailableSourceProfile("app-profile-source-changed"),
        fetch: async () => { entered.resolve(); await held.promise; return new Response(profilePNG, { headers: { "content-type": "image/png" } }); } });
    const reading = pending.read(); await entered.promise; current = false; held.resolve();
    assert.equal((await reading).identity.state, "unavailable");
    await pending.close();
    await assert.rejects(readFile(path.join(app.context.dataDir, "github-profile", "profile.json")), { code: "ENOENT" });
});
