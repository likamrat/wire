// Runs only the test files named on the command line, from the repository root.
// An empty list makes `node --test` discover tests on its own, so it is refused,
// as are globs, directories, missing paths and anything outside this repository.
import { spawn } from "node:child_process";
import { realpathSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = realpathSync(path.dirname(path.dirname(fileURLToPath(import.meta.url))));
const from = process.env.INIT_CWD || process.cwd();
const refuse = message => {
    console.error(`test:files refused: ${message}\nUsage: npm run test:files -- <test file> [...] [--test-name-pattern=<pattern>]`);
    process.exit(2);
};

const options = [], files = [];
for (const arg of process.argv.slice(2)) {
    // Runner options must use the single-token --test-*=value form, so a value can't be read as a path.
    if (arg.startsWith("-")) {
        if (!/^--test-[a-z-]+(?:=.*)?$/.test(arg)) refuse(`unsupported option ${arg}. Only --test-* runner options are passed through.`);
        options.push(arg);
        continue;
    }
    if (/[*?[\]{}]/.test(arg)) refuse(`${arg} is a glob. Name each test file.`);
    let real;
    try { real = realpathSync(path.resolve(from, arg)); } catch { refuse(`${arg} does not exist.`); }
    const relative = path.relative(root, real);
    if (!relative || relative.startsWith("..") || path.isAbsolute(relative)) refuse(`${arg} is outside the repository at ${root}.`);
    if (!statSync(real).isFile()) refuse(`${arg} is a directory. Name each test file.`);
    files.push(relative.split(path.sep).join("/"));
}
if (!files.length) refuse("no test files were given.");

const child = spawn(process.execPath, ["--test", ...options, ...new Set(files)], { cwd: root, stdio: "inherit" });
child.on("exit", (code, signal) => { process.exitCode = signal ? 1 : code ?? 1; });
