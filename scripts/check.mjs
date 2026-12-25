import { readdir, readFile, realpath } from "node:fs/promises";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { integrationCheck } from "../.github/skills/wire-skill-writing/scripts/check-instructions.mjs";
import { checkAttempts } from "../.github/skills/wire-review/scripts/check-attempts.mjs";

const args = process.argv.slice(2);
if (args[0] === "--before-code" || args[0] === "--reviewed") {
    const [phase, cause, revision, expectedPlan] = args;
    if (args.length !== (phase === "--before-code" ? 3 : 5))
        throw new Error("Expected --before-code <cause> <history.json> or --reviewed <cause> <revision> <plan-hash> <history.json>");
    const history = JSON.parse((await readFile(args.at(-1), "utf8")).replace(/^\uFEFF/, ""));
    const commit = phase === "--reviewed" ? revision : undefined;
    const plan = checkAttempts(history, cause, commit);
    if (commit !== undefined && plan !== expectedPlan) throw new Error("Plan differs from the before-code receipt.");
    console.log(`WIRE ${phase.slice(2)}: ${cause}, attempt ${history.attempts.length}, plan ${plan}${commit ? `, revision ${commit}` : ""}`);
    process.exit(0);
}
const { problems, receipt } = integrationCheck(await realpath(process.cwd()), args);

async function check(directory) {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
        const file = path.join(directory, entry.name);
        if (entry.isDirectory()) {
            if (!["node_modules", ".git", "dist", "test-results", "playwright-report"].includes(entry.name)) await check(file);
        } else if (/\.(?:cjs|mjs|js)$/.test(entry.name)) {
            const result = spawnSync(process.execPath, ["--check", file], { stdio: "inherit" });
            if (result.error) throw result.error;
            if (result.status !== 0) process.exit(result.status ?? 1);
        } else if (entry.name === ".npmrc" && /^\s*(?:[^#;\s]*:)?(?:registry|replace-registry-host)\s*=/m.test(await readFile(file, "utf8"))) {
            problems.push(`${path.relative(process.cwd(), file)} must not choose a registry; npm uses each user's configured registry.`);
        }
    }
}

// Managed machines fetch only through their configured registry (often with allow-remote=none).
// npm maps registry.npmjs.org lockfile URLs to that registry; any other URL is a remote fetch it refuses.
async function checkInstallSources() {
    const manifest = JSON.parse(await readFile("package.json", "utf8"));
    const lock = JSON.parse(await readFile("package-lock.json", "utf8"));
    const allowed = new Set(Object.keys(manifest.allowScripts ?? {}).map(key => key.replace(/(.)@[^@]*$/, "$1")));
    for (const [key, entry] of Object.entries(lock.packages ?? {})) {
        if (!key) continue;
        if (entry.resolved && !entry.resolved.startsWith("https://registry.npmjs.org/")) {
            problems.push(`package-lock.json ${key} resolves to ${entry.resolved}; use https://registry.npmjs.org/ URLs.`);
        }
        if (entry.resolved && !/^sha512-[A-Za-z0-9+/]{86}==$/.test(entry.integrity ?? "")) {
            problems.push(`package-lock.json ${key} needs a SHA-512 integrity hash; found ${entry.integrity ?? "none"}.`);
        }
        const name = entry.name ?? key.replace(/^.*node_modules\//, "");
        if (entry.hasInstallScript && !allowed.has(name)) {
            problems.push(`${name} has an install script; review it and record it in package.json allowScripts.`);
        }
    }
}

if (!problems.length) {
    await check(process.cwd());
    await checkInstallSources();
}
if (problems.length) {
    for (const problem of problems) console.error(problem);
    process.exit(1);
}
console.log("JavaScript syntax, install-source and instruction checks passed.");
if (receipt) console.log(`WIRE integration passed: ${receipt}`);
