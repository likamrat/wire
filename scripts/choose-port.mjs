// Prints the port for WIRE set up in WSL (or Linux), for the plugin's wire-wsl.sh setup:
//   port="$("$node" scripts/choose-port.mjs --record "$binding")"
// Keeps the port already in that record (copilot-wsl.json); otherwise the first free port from 4000 (or WIRE_PORT)
// that a Windows WIRE doesn't record or listen on.
import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import { promisify } from "node:util";
import { choosePort, recordedPorts } from "../lib/choose-port.mjs";

const run = promisify(execFile);

async function windowsHostPorts() {
    try {
        const { stdout } = await run("cmd.exe", ["/d", "/c", "echo %LOCALAPPDATA%"], { timeout: 15000 });
        const windows = stdout.trim();
        if (!/^[A-Za-z]:\\/.test(windows)) return [];
        const { stdout: local } = await run("wslpath", ["-u", windows], { timeout: 15000 });
        return (await recordedPorts(path.join(local.trim(), "WIRE", "WindowsHost"))).reserved;
    } catch {
        return [];
    }
}

try {
    const { values } = parseArgs({ options: { record: { type: "string" } } });
    let reuse = null;
    if (values.record) {
        try { reuse = JSON.parse(await readFile(values.record, "utf8")).port ?? null; } catch (error) { if (error.code !== "ENOENT") throw error; }
    }
    console.log(await choosePort({ reuse, reserved: reuse ? [] : await windowsHostPorts() }));
} catch (error) {
    console.error(error.message);
    process.exitCode = 1;
}
