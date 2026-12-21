// Starts WIRE for a Windows host that has no WIRE.exe because app control wouldn't build or run one,
// or when Windows refuses to start an existing WIRE.exe. The plugin starts this with the host's Node.js,
// hidden and detached through Windows Management Instrumentation, so there is no console, window or
// taskbar entry. Like WIRE.exe, one launcher runs per host (a named pipe admits it) and a failed start is
// recorded in the host's last-error.txt.
// Usage: node scripts/windows-host/background.mjs <host directory>
import { readFile, realpath, rm, writeFile } from "node:fs/promises";
import net from "node:net";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const home = path.resolve(process.argv[2] ?? ".");
const errorFile = path.join(home, "last-error.txt");
const refuse = message => Object.assign(new Error(message), { code: "WIRE_LAUNCH" });
// WIRE.exe stop (the Start menu's Stop WIRE) asks over this host's pipe; each asker hears "closed" or "failed" once WIRE ends.
let owner = null, stopWanted = false;
const askers = [];

function claim() {
    return new Promise((resolve, reject) => {
        const server = net.createServer(socket => {
            socket.setEncoding("utf8");
            socket.setTimeout(2000, () => { if (!askers.includes(socket)) socket.destroy(); });
            socket.once("data", text => {
                if (text.trim() !== "stop") return socket.destroy();
                askers.push(socket);
                stopWanted = true;
                void owner?.stop();
            });
            socket.on("error", () => {});
        });
        server.once("error", error => error.code === "EADDRINUSE" ? resolve(null) : reject(error));
        server.listen(`\\\\.\\pipe\\WIRE-host-${path.basename(home)}`, () => resolve(server));
    });
}

let lock = null;
try {
    lock = await claim();
    // Another launcher for this host is starting or running WIRE; the caller waits for it.
    if (lock) {
        await rm(errorFile, { force: true });
        const binding = JSON.parse(await readFile(path.join(home, "binding.json"), "utf8"));
        if (binding.developmentMain) throw refuse("A development host starts only through WIRE.exe.");
        const own = await realpath(fileURLToPath(new URL(binding.testBuild ? "." : "../../", import.meta.url)));
        if (own.toLowerCase() !== (await realpath(binding.testBuild ? home : binding.root)).toLowerCase()) throw refuse("This host belongs to another WIRE installation.");
        process.chdir(binding.root);
        process.env.PATH = [path.dirname(binding.git), path.dirname(binding.node), process.env.PATH ?? ""].join(path.delimiter);
        process.env.WORKIQ_EVIDENCE_DATA_DIR = binding.store;
        process.env.WIRE_UPDATE_CHANNEL = "release";
        delete process.env.NODE_OPTIONS; delete process.env.NODE_PATH;
        const launcher = await import(pathToFileURL(path.join(own, "lib", "update-launch.mjs")));
        owner = await launcher.launchInstallation(binding.root, [...(binding.installed ? ["--start-installed", binding.root] : []), "--port", String(binding.port)],
            { testBuild: binding.testBuild });
        if (!owner) throw refuse("This is not a clean, managed WIRE installation on official main. No manual writer was started.");
        if (stopWanted) void owner.stop();
        process.exitCode = await owner.finished;
        if (process.exitCode !== 0) throw refuse("WIRE stopped unexpectedly. Open WIRE again to restart it.");
    }
} catch (error) {
    await writeFile(errorFile, error.code === "WIRE_LAUNCH" ? error.message
        : "WIRE couldn't check its installation, so it didn't start. Nothing was changed. If this keeps happening, report it at https://github.com/likamrat/wire/issues with this message.").catch(() => {});
    process.exitCode = 1;
} finally {
    for (const socket of askers) socket.end(process.exitCode ? "failed\n" : "closed\n");
    lock?.close();
}
