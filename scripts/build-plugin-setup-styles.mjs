// Writes the plugin's copy of WIRE's setup panel styles (lib/plugin-setup-styles.mjs).
// Usage: node scripts/build-plugin-setup-styles.mjs [--check]
import { readFile, writeFile } from "node:fs/promises";
import { buildSetupStyles } from "../lib/plugin-setup-styles.mjs";

const file = new URL("../plugin/com.github.copilot/extensions/wire/setup-styles.css", import.meta.url);
const check = process.argv.includes("--check");
if (process.argv.slice(2).some(value => value !== "--check")) throw new TypeError("Usage: node scripts/build-plugin-setup-styles.mjs [--check]");
const next = buildSetupStyles();
const current = (await readFile(file, "utf8").catch(() => "")).replaceAll("\r\n", "\n");
if (check) {
    if (current !== next) { console.error("The plugin's setup-styles.css is out of date. Run node scripts/build-plugin-setup-styles.mjs."); process.exit(1); }
} else if (current !== next) await writeFile(file, next);
console.log(`setup-styles.css: ${Math.round(next.length / 1024)} KB`);
