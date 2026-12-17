import { existsSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";

const read = path => readFileSync(path, "utf8").replace(/^\uFEFF/, "").replaceAll("\r\n", "\n");
const templates = read(new URL("../assets/round-results-template.md", import.meta.url)).split("<!-- details -->");
const icons = { pass: "🟢", partial: "🟡", fail: "🔴", excluded: "⚪", pending: "⏳" };
const row = cells => `| ${cells.join(" | ")} |`;
const percent = (part, total) => Math.round(1000 * part / total) / 10;
const rate = (part, total) => total ? `${percent(part, total)}% (${part}/${total})` : "Not graded";
const count = (slots, status) => slots.filter(slot => slot.status === status).length;
const graded = slots => slots.filter(slot => ["pass", "partial", "fail"].includes(slot.status));
const passRate = slots => rate(count(slots, "pass"), graded(slots).length);
const clipped = value => value.length > 90 ? `${value.slice(0, 87).trimEnd().replace(/\\$/, "")}...` : value;
const sections = ["The answer", "Scores", "What's still wrong", "What got better", "Not tested", "Prompts safe to demo"];
const logLine = /^(?:\d{1,2}:\d{2}\b|\d{4}-\d\d-\d\d[T ]|(?:status|progress|update|log|activity|run log)\s*[:.-]|(?:batch|worker|grader)\s*#?\d+\b|(?:started|finished|queued|running|processing|grading|waiting for)\s+(?:batch|worker|grader|chat|prompt)\b)/i;

function requireThat(condition, message) {
    if (!condition) throw new Error(message);
}

function text(value, field) {
    requireThat(typeof value === "string" && value.trim() && !/[\r\n]|\\[rn]/.test(value),
        `${field}: use nonempty plain text on one line, without escaped line breaks.`);
    return value.trim().replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
        .replace(/[\\`*_[\]|]/g, "\\$&");
}

function table(columns, rows, empty) {
    if (!rows.length) return empty;
    return [row(columns), row(columns.map(() => "---")), ...rows.map(row)].join("\n");
}

function chart(type, title, points) {
    const labels = points.map(([label]) => `"${label}"`).join(", ");
    const values = points.map(([, value]) => value).join(", ");
    return ["```mermaid", "xychart-beta", `    title "${title}"`, `    x-axis [${labels}]`,
        '    y-axis "Pass rate (%)" 0 --> 100', `    ${type} [${values}]`, "```"].join("\n");
}

function comparison(data, scores) {
    if (data.state !== "complete" || !scores.length) return { trend: "No completed score to compare yet." };
    const points = [];
    let previous;
    for (const prior of data.history ?? []) {
        if (typeof data.basis !== "string" || !data.basis.trim() || prior.basis !== data.basis) continue;
        let { passed, graded: total } = prior;
        previous = undefined;
        // Older aggregate-only exports can support the line, never a per-model or per-prompt claim.
        if (prior.prompts) {
            requireThat(prior.state === "complete" && prior.calibrated === true, "Compare only calibrated, completed rounds.");
            const earlier = collect(prior);
            requireThat(JSON.stringify(prior.models) === JSON.stringify(data.models)
                && prior.prompts.length === data.prompts.length && prior.prompts.every((p, i) =>
                    p.number === data.prompts[i].number && p.kind === data.prompts[i].kind && p.prompt === data.prompts[i].prompt),
                "The comparison basis does not match the model and prompt plan.");
            previous = earlier.slots;
            passed = count(previous, "pass");
            total = graded(previous).length;
        }
        requireThat(Number.isSafeInteger(prior.round) && prior.round > (points.at(-1)?.round ?? 0)
            && prior.round < data.round && Number.isSafeInteger(total) && total > 0
            && Number.isSafeInteger(passed) && passed >= 0 && passed <= total,
            "History needs earlier rounds in increasing order and valid passed/graded counts.");
        points.push({ round: prior.round, passed, graded: total });
    }
    if (!points.length) return { trend: "No earlier round is comparable." };
    const last = points.at(-1).round;
    points.push({ round: data.round, passed: count(scores, "pass"), graded: scores.length });
    const trend = chart("line", "Pass rate across comparable rounds", points.map(p => [`Round ${p.round}`, percent(p.passed, p.graded)]));
    return { trend, last, previous };
}

function collect(data) {
    const { build, round, state, planned, models, prompts } = data;
    requireThat(typeof build === "string" && /^v\d+\.\d+\.\d+(?:-[A-Za-z0-9]+(?:[.-][A-Za-z0-9]+)*)?$/.test(build)
        && Number.isSafeInteger(round) && round > 0, "Use the exact version tag and a positive integer round.");
    requireThat(["not started", "in progress", "complete", "stopped"].includes(state), "Unknown round state.");
    requireThat(Array.isArray(models) && models.length && models.every(m => typeof m === "string" && /^[\p{L}\d][\p{L}\d .()+_-]*$/u.test(m) && m === m.trim())
        && new Set(models).size === models.length, "Use unique model and effort labels suitable for chart axes.");
    requireThat(Array.isArray(prompts) && prompts.length && planned === prompts.length * models.length,
        "Planned slots must equal the number of selected prompts times the number of models.");
    const seen = new Set();
    const slots = [];
    const results = [];
    const demos = [];
    for (const { number, prompt, kind, grades } of prompts) {
        requireThat(Number.isSafeInteger(number) && number > 0 && !seen.has(number), "Missing or duplicate prompt number.");
        seen.add(number);
        requireThat(kind === "known" || kind === "hidden", `Prompt ${number}: specify known or hidden.`);
        requireThat(kind !== "hidden" || prompt === undefined, `Prompt ${number}: omit hidden question text.`);
        const label = kind === "known" ? text(prompt, `Prompt ${number}`) : "Hidden prompt";
        requireThat(grades && Object.keys(grades).length === models.length && models.every(m => Object.hasOwn(grades, m)),
            `Prompt ${number}: supply exactly one result for each planned model, including pending slots.`);
        const marks = models.map(model => {
            const grade = grades[model];
            const status = typeof grade === "string" ? grade : grade?.status;
            requireThat(typeof status === "string" && Object.hasOwn(icons, status), `Prompt ${number}, ${model}: unknown grade.`);
            const reason = ["partial", "fail", "excluded"].includes(status)
                ? text(grade.reason, `Prompt ${number}, ${model} reason`) : "";
            slots.push({ number, label, model, kind, status, reason });
            return icons[status];
        });
        results.push([number, label, ...marks]);
        if (kind === "known") demos.push([number, label, marks.every(mark => mark === icons.pass) ? "🟢" : "🔴"]);
    }
    const scores = graded(slots);
    const pending = count(slots, "pending");
    const excluded = slots.filter(s => s.status === "excluded");
    const final = state === "complete" || state === "stopped";
    requireThat(!final || scores.length + excluded.length === planned,
        "At closure, graded + excluded must equal planned. Account for each pending slot.");
    requireThat(state !== "not started" || pending === planned, "Not started cannot contain grades or exclusions.");
    requireThat(!scores.length || data.calibrated === true, "Do not show scores before calibration.");
    return { slots, results, demos, scores, pending, excluded, final };
}

function change(model, group, previous) {
    const before = previous?.filter(s => s.model === model);
    if (!before?.length || !group.length) return "N/A";
    const delta = Math.round(1000 * (count(group, "pass") / group.length - count(before, "pass") / before.length)) / 10;
    return delta === 0 ? "No change" : `${delta > 0 ? "+" : ""}${delta} points`;
}

function render(data) {
    const { build, round, state, planned, models } = data;
    const { slots, results, demos, scores, pending, excluded, final } = collect(data);
    const { trend, last, previous } = comparison(data, scores);
    const summary = Array.isArray(data.summary) ? data.summary : [data.summary];
    const answer = state === "not started" ? [] : summary.map(value => text(value, "Summary"));
    requireThat(state === "not started" || (answer.length >= 1 && answer.length <= 3
        && answer.every(line => line.length <= 280 && !/^(?:[-*+] |\d+\. )/.test(line) && !logLine.test(line))),
        "Use one to three short findings. Put status updates and logs in details.");
    const verdict = final ? text(data.verdict, "Round owner's verdict") : "In progress";
    requireThat(final || data.verdict === undefined, "Leave the verdict unset until closure.");
    requireThat(!final || (verdict.length <= 40 && !logLine.test(verdict) && !/^(?:not started|in progress)$/i.test(verdict)),
        "A closed round needs a short final verdict.");
    const bars = [], ungraded = [];
    const modelDetails = [];
    const previousScores = previous && graded(previous);
    const modelRows = models.map(model => {
        const group = slots.filter(s => s.model === model);
        const measured = graded(group);
        if (measured.length) bars.push([model, percent(count(group, "pass"), measured.length)]);
        else ungraded.push(model);
        modelDetails.push([text(model, "Model"), rate(measured.length, group.length),
            ...Object.keys(icons).map(status => count(group, status))]);
        return [text(model, "Model"), passRate(group), change(model, measured, previousScores),
            passRate(group.filter(s => s.kind === "known")), passRate(group.filter(s => s.kind === "hidden"))];
    });
    const causes = Map.groupBy(scores.filter(s => s.status !== "pass"), s => s.reason);
    const issues = [...causes].map(([cause, group]) => [cause, group.length,
        group.map(s => `#${s.number} ${text(s.model, "Model")} ${icons[s.status]}`).join(", ")]);
    const problems = [...causes].sort((a, b) => b[1].length - a[1].length).slice(0, 8)
        .map(([cause, group]) => [clipped(cause), group.length, clipped(group.find(s => s.kind === "known")?.label ?? "Hidden prompt")]);
    const improvements = [];
    // collect() uses the same checked prompt and model order for both snapshots.
    previous?.forEach((before, i) => {
        const now = slots[i];
        if ((before.status === "fail" && ["partial", "pass"].includes(now.status))
            || (before.status === "partial" && now.status === "pass")) {
            improvements.push([`#${now.number} ${now.label}`, text(now.model, "Model"), `${icons[before.status]} → ${icons[now.status]}`]);
        }
    });
    const improvementColumns = ["Question", "Model", "Change"];
    const noGain = previous ? "No matched answer improved." : "No comparable prompt grades yet.";
    const questions = (data.questions ?? []).map(q => ["who", "asked", "answer", "cause"].map(key => text(q[key], key)));
    requireThat(state !== "not started" || !questions.length, "Clear the previous attempt's questions on reset.");
    const deferred = (data.deferred ?? []).map(item => [text(item.name, "Deferred check"), text(item.reason, "Deferral reason")]);
    const notTested = [...Map.groupBy(excluded, s => s.reason)].map(([reason, group]) => [clipped(reason), `${group.length} excluded`]);
    if (deferred.length) notTested.push(["Outside the approved plan", `${deferred.length} deferred`]);
    const demoRows = demos.sort((a, b) => Number(b[2] === "🟢") - Number(a[2] === "🟢"));
    const demoColumns = ["#", "Prompt", "Safe"];
    const name = `wire-eval-${build}-r${round}.md`;
    const detailsName = name.replace(/\.md$/, "-details.md");
    const progress = `${planned} planned · ${scores.length} graded · ${excluded.length} excluded · ${pending} pending`;
    const notes = entries => (entries ?? []).map(entry => `- ${text(entry, "Detail")}`).join("\n");
    const fields = {
        build, round, name, detailsName,
        status: state === "not started" ? "not started" : `**${verdict}.** Pass rate: ${passRate(slots)} · **Coverage:** ${rate(scores.length, planned)} · ${excluded.length} excluded · ${pending} pending`,
        answer: answer.map(line => `- ${line}`).join("\n") || "- No answers yet.",
        changeLabel: last ? `Change vs round ${last}` : "Change",
        progress: progress + (!final && state !== "not started" && pending ? ` · ${text(data.activity, "Current activity")}` : ""),
        modelDetails: table(["Model", "Coverage", "Passed", "Partial", "Failed", "Excluded", "Pending"], modelDetails),
        runDetails: notes(data.runDetails),
        bars: bars.length ? chart("bar", "Pass rate by model", bars) : "",
        ungraded: ungraded.length ? `Not graded: ${ungraded.map(m => text(m, "Model")).join(", ")}.` : "",
        scores: modelRows.map(row).join("\n"),
        trend,
        problems: table(["Problem", "Answers affected", "Example question"], problems, scores.length ? "No partial or failed grades." : "Not graded yet."),
        improvements: table(improvementColumns, improvements.slice(0, 5).map(r => r.map(clipped)), noGain),
        allImprovements: table(improvementColumns, improvements, noGain),
        notTested: table(["Reason", "Count"], notTested, "No exclusions or deferrals."),
        prompts: table(["#", "Prompt", ...modelRows.map(r => r[0])], results),
        causes: table(["Cause", "Runs", "Prompt and model"], issues, "No partial or failed grades."),
        excluded: table(["Prompt", "Model", "Reason"], excluded.map(s => [`⚪ #${s.number}`, text(s.model, "Model"), s.reason]), "No exclusions."),
        deferred: table(["Outside the plan", "Why unverified"], deferred, ""),
        sandbox: data.sandbox === undefined ? "No Sandbox result reported." : text(data.sandbox, "Sandbox"),
        evidence: state === "not started" ? "No results yet." : "- [Grade ledger](evidence/grades.csv)\n- [Transcripts](transcripts/)",
        questions: table(["Who", "What they asked", "Answer", "Likely cause"], questions, "Nothing asked this round."),
        logs: notes(data.logs) || "No log entries.",
        demoPreview: table(demoColumns, demoRows.slice(0, 5).map(([n, label, mark]) => [n, clipped(label), mark]), "No known prompts."),
        demos: table(demoColumns, demoRows, "No known prompts."),
    };
    const [page, details] = templates.map(template => template.replace(/\{\{(\w+)\}\}/g, (_, key) => {
        requireThat(Object.hasOwn(fields, key), `Unknown template field: ${key}`);
        return fields[key];
    }).replace(/\n{3,}/g, "\n\n").trim() + "\n");
    return { page, name, details, detailsName };
}

function checkNavigation(page) {
    const links = /\[[^\]\n]*\](?:\([^\n)]*\)|\[[^\]\n]*\])|<a\b[^>\n]*>.*?<\/a>|<https?:\/\/[^>\n]+>/gi;
    const line = page.split("\n").findIndex(value => {
        if (!value.includes("·")) return false;
        const matches = [...value.matchAll(links)];
        return matches.some((match, i) => i && value.slice(matches[i - 1].index + matches[i - 1][0].length, match.index).includes("·"));
    });
    requireThat(line === -1, `Horizontal navigation at line ${line + 1}. Use one link per line in a short vertical list.`);
}

function check(page, expected, main = true) {
    checkNavigation(page);
    const errors = [];
    if (/!\[|<img\b|<svg\b|<progress\b|\]\([^)]*\.svg\b/i.test(page)) errors.push("Use inline Mermaid charts only.");
    if (/\\[rn]/.test(page)) errors.push("Replace literal escaped line breaks.");
    if (page.split("\n## ").at(-1).split("\n")[0] !== "Prompts safe to demo") errors.push("Put Prompts safe to demo last.");
    if (main) {
        const prose = page.replace(/^```mermaid\n[^]*?^```\n?/gm, "").trimEnd().split("\n").filter(line => !line.startsWith("|"));
        if (prose.length > 60 || prose.join(" ").split(/\s+/).length > 400)
            errors.push("Keep results to 60 lines and 400 words outside tables and charts.");
        const headings = prose.filter(line => line.startsWith("## ")).map(line => line.slice(3));
        if (headings.join("\n") !== sections.join("\n")) errors.push(`Expected section order: ${sections.join(", ")}.`);
        const bullets = prose.filter(line => line.startsWith("- "));
        if (bullets.length > 3) errors.push("Keep The answer to three bullets.");
        const allowed = new Set(expected.split("\n"));
        if (prose.some(line => line && !allowed.has(line) && !line.startsWith("#"))
            || bullets.some(line => logLine.test(line.slice(2))))
            errors.push("Keep extra status, log and narrative paragraphs in details.");
    }
    if (page !== expected) {
        const lines = page.split("\n");
        const first = expected.split("\n").findIndex((line, i) => line !== lines[i]);
        errors.push(`${main ? "Results" : "Details"} differ from the round snapshot at line ${first < 0 ? expected.split("\n").length : first + 1}.`);
    }
    requireThat(!errors.length, errors.join("\n"));
}

function writePair(target, page, companion, details) {
    const previous = existsSync(target) ? read(target) : null;
    const priorDetails = existsSync(companion) ? read(companion) : null;
    if (previous === page && priorDetails === details) return;
    if (previous !== null || priorDetails !== null) {
        const [title, , status] = previous?.split("\n") ?? [];
        requireThat(title === page.split("\n")[0] && priorDetails?.split("\n")[0] === details.split("\n")[0],
            "Refusing to replace an incomplete or unrelated pair.");
        requireThat(status === "not started" || status?.startsWith("**In progress.** "),
            "Refusing to change a closed or unrecognized report.");
    }
    const staged = new Set();
    function stage(file, content, main) {
        const temp = `${file}.${process.pid}.tmp`;
        writeFileSync(temp, content, { flag: "wx" });
        staged.add(temp);
        check(read(temp), content, main);
        return temp;
    }
    try {
        const front = stage(target, page, true);
        const back = stage(companion, details, false);
        // Publish the entry point last. A locked Editor file must not leave a mismatched pair.
        renameSync(back, companion);
        staged.delete(back);
        try {
            renameSync(front, target);
            staged.delete(front);
        } catch (error) {
            if (priorDetails === null) unlinkSync(companion);
            else writeFileSync(companion, priorDetails);
            throw error;
        }
    } finally {
        for (const temp of staged) unlinkSync(temp);
    }
}

function main(input, action, ...extra) {
    requireThat(input && action && !extra.length, "Usage: node eval-results.mjs <snapshot.json> <results.md|--write> or --check-navigation <casebook.md>");
    if (input === "--check-navigation") {
        checkNavigation(read(action));
        console.log(`Verified navigation: ${action}`);
        return;
    }
    const { page, name, details, detailsName } = render(JSON.parse(read(input)));
    const target = action === "--write" ? join(dirname(input), name) : action;
    requireThat(basename(target) === name, `Expected filename: ${name}`);
    const companion = join(dirname(target), detailsName);
    if (action === "--write") writePair(target, page, companion, details);
    check(read(target), page);
    check(read(companion), details, false);
    console.log(`Verified ${target}\nDetails: ${companion}`);
}

try {
    main(...process.argv.slice(2));
} catch (error) {
    console.error(error.message);
    process.exitCode = 1;
}
