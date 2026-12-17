import { readFileSync } from "node:fs";

const types = ["Added", "Changed", "Fixed", "Removed"];
const internal = [
    /\b(?:internal (?:notes?|only|review)|worker (?:notes?|discussion|handoff)|handoff|carry[- ]?overs?|TODO|FIXME)\b/i,
    /\b(?:evals?|evaluation (?:rounds?|results?|steps?|scores?|verdict|runs?)|round\s*#?\d+|graders?|grading|verdict|pass rate|scorecard|test (?:plans?|suites?|matrix|lists?|builds?|runs?|results?)|test\.\d+|candidate (?:builds?|history)|build\s*#?\d+)\b/i,
    /\b(?:scores?|passed|failed|partial)\s*[:=]\s*\d|\b\d+\s+(?:tests? (?:passed|failed)|passed|graded|excluded)\b/i,
    /\b(?:commit|revision)\s+[a-f\d]{7,40}\b|<!--/i,
];
const privatePath = /\b[a-z]:[\\/]|\\\\|file:\/\/|ghapp:|\/(?:Users|home|mnt|tmp)\/|\.copilot[\\/]|session-state[\\/]|localhost\b|127\.0\.0\.1|\[::1\]/i;

function check(source, required) {
    const errors = [];
    const seen = new Set();
    const entries = new Set();
    let summary = false, section, area;
    function finishArea() {
        if (area && !area.entries) errors.push(`Line ${area.line}: empty area.`);
    }
    function finishSection() {
        finishArea();
        if (section && !area) errors.push(`Line ${section.line}: missing #### area heading.`);
    }
    for (const [index, raw] of source.split(/\r?\n/).entries()) {
        const line = raw.trim();
        if (!line) continue;
        const lineNumber = index + 1;
        const problem = reason => errors.push(`Line ${lineNumber}: ${reason}`);
        if (internal.some(pattern => pattern.test(line))) problem("remove internal process or evaluation text.");
        if (privatePath.test(line)) problem("remove private paths and local links.");
        for (const match of line.matchAll(/\]\(([^)]+)\)|https?:\/\/[^\s)>]+/gi)) {
            const target = match[1] ?? match[0];
            if (!/^https:\/\/(?:github\.com\/likamrat\/wire(?:\/|$)|learn\.microsoft\.com\/|support\.microsoft\.com\/)/i.test(target)
                || /(?:^|\/)\.\.(?:\/|$)|[?&](?:token|sig|key)=/i.test(target))
                problem("check link: expected a public WIRE or Microsoft documentation URL.");
        }
        if (line.startsWith("### ")) {
            finishSection();
            const type = line.slice(4).trim();
            if (!required.includes(type) && type !== "Known limits") problem("unexpected section.");
            if (seen.has(type)) problem("duplicate section.");
            seen.add(type);
            section = { line: lineNumber, areas: new Set() };
            area = undefined;
        } else if (line.startsWith("#### ")) {
            const name = line.slice(5).trim().toLowerCase();
            if (!section) problem("area outside a change section.");
            else if (section.areas.has(name)) problem("combine repeated areas in this section.");
            else section.areas.add(name);
            finishArea();
            area = { line: lineNumber, entries: 0 };
        } else if (line.startsWith("- ")) {
            if (!area) problem("entry needs a #### area heading.");
            else area.entries++;
            if (entries.has(line)) problem("duplicate release entry.");
            entries.add(line);
        } else if (!section && !line.startsWith("#")) {
            summary = true;
        } else if (index !== 0 || !line.startsWith("## What's new in ")) {
            problem("use a change heading, a #### area heading or a one-line bullet.");
        }
    }
    finishSection();
    if (!summary) errors.push("Missing opening release summary.");
    for (const type of required) if (!seen.has(type)) errors.push(`Missing ### ${type}.`);
    return errors;
}

try {
    const [path, option, ...extra] = process.argv.slice(2);
    const required = option?.startsWith("--sections=") ? option.slice(11).split(",") : types;
    if (!path || extra.length || (option && !option.startsWith("--sections=")) ||
        required.some(name => !types.includes(name)) || new Set(required).size !== required.length)
        throw new Error("Usage: node check-release-notes.mjs <public-notes.md> [--sections=Added,Changed,Fixed,Removed]");
    const errors = check(readFileSync(path, "utf8"), required);
    if (errors.length) throw new Error(errors.join("\n"));
    console.log("Release note structure checked. Confirm scope and public claims against the private map.");
} catch (error) {
    console.error(error.message);
    process.exitCode = 1;
}
