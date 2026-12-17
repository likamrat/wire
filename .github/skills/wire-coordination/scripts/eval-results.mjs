import { existsSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";

const read = path => readFileSync(path, "utf8").replace(/^\uFEFF/, "").replaceAll("\r\n", "\n");
const template = read(new URL("../assets/round-results-template.md", import.meta.url));
const icons = { pass: "🟢", partial: "🟡", fail: "🔴", excluded: "⚪", pending: "⏳" };
const row = cells => `| ${cells.join(" | ")} |`;
const percent = (part, total) => Math.round(1000 * part / total) / 10;
const rate = (part, total) => total ? `${percent(part, total)}% (${part}/${total})` : "Not graded";
const count = (slots, status) => slots.filter(slot => slot.status === status).length;
const graded = slots => slots.filter(slot => ["pass", "partial", "fail"].includes(slot.status));
const passRate = slots => rate(count(slots, "pass"), graded(slots).length);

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
    if (data.state !== "complete" || !scores.length) return "No completed score to compare yet.";
    const points = [];
    for (const prior of data.history ?? []) {
        if (typeof data.basis !== "string" || !data.basis.trim() || prior.basis !== data.basis) continue;
        requireThat(Number.isSafeInteger(prior.round) && prior.round > (points.at(-1)?.round ?? 0)
            && prior.round < data.round && Number.isSafeInteger(prior.graded) && prior.graded > 0
            && Number.isSafeInteger(prior.passed) && prior.passed >= 0 && prior.passed <= prior.graded,
            "History needs earlier rounds in increasing order and valid passed/graded counts.");
        points.push(prior);
    }
    if (!points.length) return "No earlier round is comparable.";
    points.push({ round: data.round, passed: count(scores, "pass"), graded: scores.length });
    return chart("line", "Pass rate across comparable rounds", points.map(p => [`Round ${p.round}`, percent(p.passed, p.graded)]));
}

function render(data) {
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
            slots.push({ number, model, kind, status, reason });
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
    const summary = state === "not started" ? "not started" : text(data.summary, "Summary");
    requireThat(summary.length <= 280 && !/^(?:[-*+] |\d+\. )/.test(summary), "Lead with one short summary, not a list.");
    const verdict = final ? text(data.verdict, "Round owner's verdict") : "In progress";
    requireThat(final || data.verdict === undefined, "Leave the verdict unset until closure.");
    requireThat(!final || !/^(?:not started|in progress)$/i.test(verdict), "A closed round needs a final verdict.");
    const bars = [], ungraded = [];
    const modelRows = models.map(model => {
        const group = slots.filter(s => s.model === model);
        const total = graded(group).length;
        if (total) bars.push([model, percent(count(group, "pass"), total)]);
        else ungraded.push(model);
        return [text(model, "Model"), passRate(group), rate(total, group.length),
            passRate(group.filter(s => s.kind === "known")), passRate(group.filter(s => s.kind === "hidden")),
            count(group, "partial"), count(group, "fail"), count(group, "excluded")];
    });
    const causes = Map.groupBy(scores.filter(s => s.status !== "pass"), s => s.reason);
    const issues = [...causes].map(([cause, group]) => [cause, group.length,
        group.map(s => `#${s.number} ${text(s.model, "Model")} ${icons[s.status]}`).join(", ")]);
    const questions = (data.questions ?? []).map(q => ["who", "asked", "answer", "cause"].map(key => text(q[key], key)));
    requireThat(state !== "not started" || !questions.length, "Clear the previous attempt's questions on reset.");
    const deferred = (data.deferred ?? []).map(item => [text(item.name, "Deferred check"), text(item.reason, "Deferral reason")]);
    const progress = `${planned} planned · ${scores.length} graded · ${excluded.length} excluded · ${pending} pending`;
    const breakdown = `🟢 ${count(scores, "pass")} passed · 🟡 ${count(scores, "partial")} partial · 🔴 ${count(scores, "fail")} failed`;
    const fields = {
        build, round,
        summary: state === "not started" ? summary : `**${verdict}.** ${summary}`,
        progress: state === "not started" ? "" : `**Pass rate:** ${passRate(slots)} · **Coverage:** ${rate(scores.length, planned)}\n\n`
            + progress + (pending ? ` · ${text(data.activity, "Current activity")}` : "")
            + (scores.length ? `\n\n${breakdown}` : ""),
        bars: bars.length ? chart("bar", "Pass rate by model", bars) : "",
        ungraded: ungraded.length ? `Not graded: ${ungraded.map(m => text(m, "Model")).join(", ")}.` : "",
        scores: modelRows.map(row).join("\n"),
        trend: comparison(data, scores),
        prompts: table(["#", "Prompt", ...modelRows.map(r => r[0])], results),
        causes: table(["Cause", "Runs", "Prompt and model"], issues, "No partial or failed grades."),
        excluded: table(["Prompt", "Model", "Reason"], excluded.map(s => [`⚪ #${s.number}`, text(s.model, "Model"), s.reason]), "No exclusions."),
        deferred: table(["Outside the plan", "Why unverified"], deferred, ""),
        evidence: state === "not started" ? "No results yet." : "[Grade ledger](evidence/grades.csv) · [Transcripts](transcripts/)",
        questions: table(["Who", "What they asked", "Answer", "Likely cause"], questions, "Nothing asked this round."),
        demos: demos.sort((a, b) => Number(b[2] === "🟢") - Number(a[2] === "🟢")).map(row).join("\n"),
    };
    const page = template.replace(/\{\{(\w+)\}\}/g, (_, key) => {
        requireThat(Object.hasOwn(fields, key), `Unknown template field: ${key}`);
        return fields[key];
    }).replace(/\n{3,}/g, "\n\n").trimEnd() + "\n";
    return { page, name: `wire-eval-${build}-r${round}.md` };
}

function check(page, expected) {
    const errors = [];
    if (/!\[|<img\b|<svg\b|<progress\b|\]\([^)]*\.svg\b/i.test(page)) errors.push("Use inline Mermaid charts only.");
    if (/\\[rn]/.test(page)) errors.push("Replace literal escaped line breaks.");
    if (page.split("\n## ").at(-1).split("\n")[0] !== "Prompts safe to demo") errors.push("Put Prompts safe to demo last.");
    if (page !== expected) {
        const lines = page.split("\n");
        const first = expected.split("\n").findIndex((line, i) => line !== lines[i]);
        errors.push(`Page differs from the round snapshot at line ${first < 0 ? expected.split("\n").length : first + 1}.`);
    }
    requireThat(!errors.length, errors.join("\n"));
}

try {
    const [input, action, ...extra] = process.argv.slice(2);
    requireThat(input && action && !extra.length, "Usage: node eval-results.mjs <snapshot.json> <results.md|--write>");
    const { page, name } = render(JSON.parse(read(input)));
    const target = action === "--write" ? join(dirname(input), name) : action;
    requireThat(basename(target) === name, `Expected filename: ${name}`);
    if (action === "--write") {
        if (existsSync(target)) {
            const previous = read(target);
            const [title, , status] = previous.split("\n");
            requireThat(title === page.split("\n")[0], "Refusing to replace another report.");
            requireThat(status === "not started" || status?.startsWith("**In progress.** ") || previous === page,
                "Refusing to change a closed or unrecognized report.");
        }
        const temp = `${target}.${process.pid}.tmp`;
        writeFileSync(temp, page, { flag: "wx" });
        try {
            check(read(temp), page);
            renameSync(temp, target);
        } catch (error) {
            unlinkSync(temp);
            throw error;
        }
    }
    check(read(target), page);
    console.log(`Verified ${target}`);
} catch (error) {
    console.error(error.message);
    process.exitCode = 1;
}
