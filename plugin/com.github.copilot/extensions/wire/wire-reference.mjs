import { readdir, readFile } from "node:fs/promises";
import { WireToolError } from "./wire-evidence.mjs";

// The WIRE skills' reference pages, served by name, so an agent limited to WIRE's own tools can read them. A skill's own
// instructions (its SKILL.md, by the skill's name) are served too, for a chat where the app couldn't load WIRE's skills.
const SKILLS = new URL("../../../skills/", import.meta.url);
const NAME = /^[a-z0-9-]{1,60}$/;

export async function listReferences(root = SKILLS) {
    const found = new Map();
    for (const skill of await readdir(root, { withFileTypes: true })) {
        if (!skill.isDirectory()) continue;
        const files = await readdir(new URL(`${skill.name}/references/`, root)).catch(() => []);
        for (const file of files.filter(item => item.endsWith(".md"))) found.set(file.slice(0, -3), new URL(`${skill.name}/references/${file}`, root));
        if (!found.has(skill.name) && (await readdir(new URL(`${skill.name}/`, root)).catch(() => [])).includes("SKILL.md")) found.set(skill.name, new URL(`${skill.name}/SKILL.md`, root));
    }
    return found;
}

// `skillFirst(name)`: whether a skill's instructions should first be loaded with the skill tool, which carries them whole.
export async function readReference({ name } = {}, root = SKILLS, { skillFirst = () => false } = {}) {
    const references = await listReferences(root);
    if (typeof name !== "string" || !NAME.test(name) || !references.has(name)) {
        throw new WireToolError("reference_not_found", `No WIRE reference is called that. These exist: ${[...references.keys()].sort().join(", ")}.`);
    }
    if (references.get(name).pathname.endsWith("/SKILL.md") && skillFirst(name))
        return { name, loadWithSkillTool: true, answer: `Load ${name} with the skill tool. Ask for it here again only if the skill tool fails or isn't one of your tools.` };
    // A skill's instructions without their frontmatter, which is for the app's skill list.
    const text = (await readFile(references.get(name), "utf8")).replaceAll("\r\n", "\n");
    return { name, text: references.get(name).pathname.endsWith("/SKILL.md") ? text.replace(/^---\n[\s\S]*?\n---\n+/, "") : text };
}
