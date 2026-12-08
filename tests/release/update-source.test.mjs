import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createUpdateSource } from "../../lib/update-source.mjs";

test("main offers each exact commit; public offers require a published tag on main; edited installs refuse", async t => {
    const tmp = await mkdtemp(path.join(os.tmpdir(), "wire-update-source-"));
    t.after(() => rm(tmp, { recursive: true, force: true }));
    const origin = path.join(tmp, "origin"), root = path.join(tmp, "user clone");
    await mkdir(origin);
    const git = (cwd, ...args) => execFileSync("git", ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid",
        "-c", "commit.gpgSign=false", ...args], { cwd, stdio: ["ignore","pipe","pipe"] }).toString().trim();
    git(origin, "init", "-b", "main");
    async function commit(name, text) {
        const file = path.join(origin, name);
        await mkdir(path.dirname(file), { recursive: true }); await writeFile(file, text);
        git(origin, "add", "--", name); git(origin, "commit", "-m", "Fixture change");
        return git(origin, "rev-parse", "HEAD");
    }
    const installed = await commit("lib/example.mjs", "export const version=1;");
    git(tmp, "clone", origin, root);
    const source = createUpdateSource({ fixtureRemote: origin, channel:"main" });
    // The branch is still refs/heads/main even when Git abbreviates it as heads/main.
    git(root, "tag", "main", installed);
    assert.equal((await source.inspectInstallation(root)).installed, installed);
    await commit("docs/manual.md", "Read the updated manual.");
    await commit("CHANGELOG.md", "Documentation outside the docs directory.");
    await commit("web/frontend/README.md", "Contributor instructions beside code.");
    await commit("web/frontend/demo.test.ts", "// fixture test");
    await commit(".github/workflows/check.yml", "name: test");
    assert.equal((await source.checkMain(root, installed)).candidate, git(origin,"rev-parse","HEAD"));
    await commit("lib/example.mjs", "export const version=2;");
    const tip = await commit("README.md", "A later docs commit.");
    const result = await source.checkMain(root, installed);
    assert.equal(result.candidate, tip);
    const later = await commit("docs/notes.md", "No app change.");
    assert.notEqual((await source.checkMain(root, installed)).fingerprint, result.fingerprint);
    await commit("lib/example.mjs", "export const version=1;");
    assert.equal((await source.checkMain(root, installed)).candidate, git(origin,"rev-parse","HEAD"));
    await commit("docs/in-app-help.md", "First bundled help");
    const helpBase = await commit("lib/update-runtime-docs.json", '["docs/in-app-help.md"]');
    const helpTip = await commit("docs/in-app-help.md", "Changed bundled help");
    assert.equal((await source.checkMain(root, helpBase)).candidate, helpTip);
    const depsTip = await commit("package-lock.json", '{"lockfileVersion":3}');
    assert.equal((await source.checkMain(root, helpTip)).candidate, depsTip);
    const startTip = await commit("scripts/start.mjs", "// changed launcher");
    assert.equal((await source.checkMain(root, depsTip)).candidate, startTip);
    const tag = "v1.0.2";
    let record = null, location, limited = false, notesReads = 0, feed = null;
    const fetcher = async (url, init) => {
        if (url === "https://github.com/likamrat/wire/releases/latest") {
            assert.equal(init.method, "HEAD"); assert.equal(init.redirect, "manual");
            return location || record ? new Response(null, {status:302, headers:{location: location ?? record.html_url}}) : new Response(null, {status:404});
        }
        if (url === "https://github.com/likamrat/wire/releases.atom") return feed ? new Response(feed) : new Response(null, {status:404});
        assert.equal(url, `https://api.github.com/repos/likamrat/wire/releases/tags/${tag}`); notesReads++;
        if (limited) return new Response(null, {status:403,headers:{"x-ratelimit-remaining":"0","x-ratelimit-reset":String(Math.floor(Date.now()/1000)+3600)}});
        return Response.json(record);
    };
    const published = createUpdateSource({ fixtureRemote:origin, channel:"release", fetcher });
    git(origin,"tag",tag,later);
    await assert.rejects(published.checkMain(root,installed),/did not identify a latest stable/,"a tag alone is not a release");
    for (location of [`https://other.invalid/likamrat/wire/releases/tag/${tag}`,`/another/wire/releases/tag/${tag}`,`/likamrat/wire/releases/tag/${tag}-rc.1`]) {
        await assert.rejects(published.checkMain(root,installed),/did not identify a latest stable/);
    }
    location = null;
    record = {tag_name:tag,draft:false,prerelease:false,published_at:"2026-11-25T12:00:00Z",body:"## What's new in v1.0.2\n\nUpdated guides.",html_url:`https://github.com/likamrat/wire/releases/tag/${tag}`};
    for (const flag of ["draft","prerelease"]) {
        record[flag] = true;
        await assert.rejects(published.checkMain(root,installed),/stable version/);
        record[flag] = false;
    }
    assert.equal((await published.checkMain(root,startTip)).candidate,null,"never downgrade an ahead build");
    const offer = await published.checkMain(root,installed);
    assert.equal(offer.candidate,later);
    assert.equal(offer.release.notes,record.body);
    const readsBefore = notesReads;
    await commit("docs/unreleased.md", "Not published.");
    assert.deepEqual(await published.checkMain(root, installed, { automatic: true }), offer);
    assert.equal(notesReads, readsBefore);
    assert.equal(git(root, "rev-parse", "refs/wire-updates/main"), startTip, "unchanged publication did not fetch main");
    limited = true;
    const cold = createUpdateSource({fixtureRemote:origin,channel:"release",fetcher});
    t.mock.timers.enable({apis:["Date"], now:Date.now()});
    const firstWindow = await cold.checkMain(root,installed);
    assert.equal(firstWindow.candidate,later); assert.equal(firstWindow.release.notes,"");
    const reopened = createUpdateSource({fixtureRemote:origin,channel:"release",fetcher});
    const repeat = await reopened.checkMain(root,installed,{lastCheck:firstWindow});
    assert.equal(repeat.candidate,later); assert.equal(notesReads,readsBefore+1,"a restart honors the API wait");
    t.mock.timers.tick(3601000);
    const secondWindow = await reopened.checkMain(root,installed,{automatic:true,lastCheck:repeat});
    assert.equal(secondWindow.candidate,later); assert.equal(notesReads,readsBefore+2);
    assert.ok(secondWindow.notesRetryAt > firstWindow.notesRetryAt,"repeated exhaustion in a new window does not suppress discovery");
    assert.match(firstWindow.notesUnavailable, /rate limit was reached \(HTTP 403\)/, "missing notes keep GitHub's reason");
    const staged = await reopened.checkMain(root,installed,{lastCheck:secondWindow,staging:true});
    assert.equal(staged.notesUnavailable, secondWindow.notesUnavailable, "staging keeps the reason without asking GitHub");
    assert.equal(staged.fingerprint, secondWindow.fingerprint); assert.equal(notesReads,readsBefore+2);
    limited = false;
    t.mock.timers.tick(3601000);
    const recovered = await reopened.checkMain(root,installed,{automatic:true,lastCheck:staged});
    assert.equal(recovered.release.notes, record.body, "notes are read again after GitHub's wait");
    assert.equal(recovered.notesUnavailable, undefined);
    // GitHub's public release feed isn't counted against the API limit, so it supplies notes first.
    limited = true;
    feed = `<feed><entry><id>tag:github.com,2008:Repository/1/v1.0.20</id><link rel="alternate" type="text/html" href="https://github.com/likamrat/wire/releases/tag/v1.0.20"/>
        <content type="html">&lt;p&gt;Wrong release.&lt;/p&gt;</content></entry>
        <entry><id>tag:github.com,2008:Repository/1/${tag}</id><link rel="alternate" type="text/html" href="https://github.com/likamrat/wire/releases/tag/${tag}"/>
        <content type="html">&lt;h2&gt;What&amp;#39;s new in ${tag}&lt;/h2&gt;\n&lt;h3&gt;Guides&lt;/h3&gt;\n&lt;ul&gt;\n&lt;li&gt;&lt;p&gt;Turn on &lt;strong&gt;Include archived chats&lt;/strong&gt; &amp;amp; read.&lt;/p&gt;&lt;/li&gt;\n&lt;li&gt;Second &lt;code&gt;item&lt;/code&gt; in the &lt;a href="https://github.com/likamrat/wire/blob/v1.0.2/docs/user-guide.md#update-wire" rel="nofollow"&gt;user &lt;strong&gt;guide&lt;/strong&gt;&lt;/a&gt;&lt;/li&gt;\n&lt;/ul&gt;\n&lt;ol start="2"&gt;\n&lt;li&gt;&lt;em&gt;Open&lt;/em&gt; the\nreader&lt;/li&gt;\n&lt;li&gt;Read&lt;/li&gt;\n&lt;/ol&gt;</content></entry></feed>`;
    const fromFeed = await createUpdateSource({fixtureRemote:origin,channel:"release",fetcher}).checkMain(root,installed);
            // Bold, italics, code, links and numbered items reach the reader as Markdown; wrapped lines stay one line.
    assert.equal(fromFeed.release.notes, `## What's new in ${tag}\n### Guides\n- Turn on **Include archived chats** & read.\n`
                + "- Second `item` in the [user **guide**](https://github.com/likamrat/wire/blob/v1.0.2/docs/user-guide.md#update-wire)\n2. *Open* the reader\n3. Read");
    assert.equal(fromFeed.notesUnavailable, undefined); assert.equal(notesReads, readsBefore+3, "the rate-limited API wasn't asked");
    feed = null; limited = false;
    git(origin,"tag","-f",tag,tip);
    await assert.rejects(published.checkMain(root,installed),/tag changed/);
    git(root, "remote", "set-url", "origin", "https://github.com/likamrat/wire.git/");
    assert.equal((await createUpdateSource().inspectInstallation(root)).installed, installed);
    git(root, "remote", "set-url", "origin", "https://github.com/another-owner/wire.git/");
    await assert.rejects(source.inspectInstallation(root), /official WIRE repository/);
    git(root, "remote", "set-url", "origin", origin);
    await writeFile(path.join(root, "lib", "example.mjs"), "// user edit");
    await assert.rejects(source.checkMain(root, installed), /local changes/i);
    assert.equal(git(root, "rev-parse", "HEAD"), installed);
    assert.notEqual(later, tip);
});

test("an update whose npm install is refused names npm's reason", async t => {
    const tmp = await mkdtemp(path.join(os.tmpdir(), "wire-update-npm-"));
    const saved = { remote: process.env.npm_config_allow_remote, cache: process.env.npm_config_cache };
    t.after(async () => {
        for (const [key, value] of [["npm_config_allow_remote", saved.remote], ["npm_config_cache", saved.cache]]) {
            if (value === undefined) delete process.env[key]; else process.env[key] = value;
        }
        await rm(tmp, { recursive: true, force: true });
    });
    const origin = path.join(tmp, "origin"), root = path.join(tmp, "clone"), stage = path.join(tmp, "stage");
    await mkdir(path.join(origin, "lib"), { recursive: true }); await mkdir(stage);
    const git = (cwd, ...args) => execFileSync("git", ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid",
        "-c", "commit.gpgSign=false", ...args], { cwd, stdio: ["ignore","pipe","pipe"] }).toString().trim();
    git(origin, "init", "-b", "main");
    await writeFile(path.join(origin, "lib", "update-compatibility.json"), "{}");
    await writeFile(path.join(origin, "package.json"), JSON.stringify({ name: "fixture", version: "1.0.0", dependencies: { "left-pad": "1.3.0" } }));
    git(origin, "add", "."); git(origin, "commit", "-m", "Installed");
    const installed = git(origin, "rev-parse", "HEAD");
    git(tmp, "clone", origin, root);
    // A lockfile URL outside the configured registry, as a private feed once wrote.
    await writeFile(path.join(origin, "package-lock.json"), JSON.stringify({ name: "fixture", version: "1.0.0", lockfileVersion: 3, packages: {
        "": { name: "fixture", version: "1.0.0", dependencies: { "left-pad": "1.3.0" } },
        "node_modules/left-pad": { version: "1.3.0", resolved: "https://feed.example.invalid/npm/registry/left-pad/-/left-pad-1.3.0.tgz",
            integrity: "sha512-XI5MPzVNApjAyhQzphX8BkmKsKUxD4LdyK24iZeQEQjeR6Q/0Gg/u8rh5RVZDtqLA+i0WkfTOUc9fWqgv8z4Q==" } } }));
    git(origin, "add", "."); git(origin, "commit", "-m", "Candidate");
    const source = createUpdateSource({ fixtureRemote: origin, channel: "main" });
    const offer = await source.checkMain(root, installed);
    process.env.npm_config_allow_remote = "none";
    process.env.npm_config_cache = path.join(tmp, "npm-cache");
    await assert.rejects(source.stageMain(root, offer, stage),
        /could not be installed\. This computer's npm settings refuse a package source the update asks for\. \(npm EALLOWREMOTE\) WIRE is still running\./);
});
