import { readdir, readFile } from "node:fs/promises";
import { WireToolError } from "./wire-evidence.mjs";

// The WIRE skills' reference pages, served by name, so an agent limited to WIRE's own tools can read them.
const SKILLS = new URL("../../../skills/", import.meta.url);
const NAME = /^[a-z0-9-]{1,60}$/;

export async function listReferences(root = SKILLS) {
    const found = new Map();
    for (const skill of await readdir(root, { withFileTypes: true })) {
        if (!skill.isDirectory()) continue;
        const files = await readdir(new URL(`${skill.name}/references/`, root)).catch(() => []);
        for (const file of files.filter(item => item.endsWith(".md"))) found.set(file.slice(0, -3), new URL(`${skill.name}/references/${file}`, root));
    }
    return found;
}

export async function readReference({ name } = {}, root = SKILLS) {
    const references = await listReferences(root);
    if (typeof name !== "string" || !NAME.test(name) || !references.has(name)) {
        throw new WireToolError("reference_not_found", `No WIRE reference is called that. These exist: ${[...references.keys()].sort().join(", ")}.`);
    }
    return { name, text: (await readFile(references.get(name), "utf8")).replaceAll("\r\n", "\n") };
}
