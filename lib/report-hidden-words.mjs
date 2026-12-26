import { createHmac } from "node:crypto";
import { normalizeEndpoint } from "./analytics.mjs";
import { freezeEvaluationFacts } from "./report-facts.mjs";
import { compareReportResultFacts } from "./report-result-facts.mjs";
import { failedCallStatuses } from "./report-failed-calls.mjs";
import { serviceCategories } from "./service-categories.mjs";
import { time } from "./time.mjs";

const LEFT_OUT = "[left out]";
const literal = term => term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export const technicalTitle = (tools, graphActivities) => [
    ...tools.map(tool => `${tool.tool}${tool.requestedApiPath ? ` on ${tool.requestedApiPath.path}` : ""}`),
    ...graphActivities.map(activity => `${activity.evidenceLevel} on ${activity.endpoint.label}`),
].join("; ") || "Recorded operation";

// The words a person hides, applied to everything a report copies from the record. Recorded names WIRE counts by, such as
// tools and services, and details every report needs come out of the readable files only; remainingWords() says where they stay.
export function createWordHider(terms) {
    // Looked for one by one and at every position, so one word never hides another it overlaps.
    const patterns = terms.map(term => new RegExp(`(?=(${literal(term)}))`, "giu"));
    const rangesIn = value => patterns.flatMap(pattern => [...value.matchAll(pattern)].map(match => [match.index, match.index + match[1].length]));
    const matches = value => typeof value === "string" && rangesIn(value).length > 0;
    // A path loses every part any of the words touches; the rest still says which operation it was.
    function path(value, placeholder = "{id}") {
        const ranges = rangesIn(value);
        if (!ranges.length) return value;
        let at = 0;
        return value.split("/").map(part => {
            const from = at, to = at + part.length;
            at = to + 1;
            return part && ranges.some(([start, end]) => start < to && end > from) ? placeholder : part;
        }).join("/");
    }
    function pathShape(value) {
        if (!value || typeof value !== "object") return value;
        return { ...value, ...(typeof value.path === "string" ? { path: path(value.path, "{withheld}") } : {}),
            ...(Array.isArray(value.query) ? { query: value.query.map(item => matches(item.key) ? { key: "[withheld key]", type: "string", value: "[withheld literal]" }
                : { ...item, ...(item.fields ? { fields: item.fields.map(field => matches(field) ? "[withheld field]" : field) } : {}),
                    ...(matches(item.structure?.field) ? { structure: { type: "string", value: "[withheld literal]" } } : {}) }) } : {}) };
    }
    const endpoint = value => !matches(value?.path) && !value?.queryShape?.some(matches) ? value
        : normalizeEndpoint({ path: path(value.path ?? ""), query: value.queryShape.map(key => ({ key: matches(key) ? "{query-key}" : key })) }, value);
    function record(value) {
        if (!terms.length) return value;
        const next = { ...value,
            toolCalls: value.toolCalls.map(call => ({ ...call, requestedApiPath: pathShape(call.requestedApiPath),
                requestArgs: Object.fromEntries(Object.entries(call.requestArgs).map(([name, item]) => [name,
                    Array.isArray(item) ? item.map(pathShape) : pathShape(item)])) })),
            graphActivities: value.graphActivities.map(activity => ({ ...activity, endpoint: endpoint(activity.endpoint) })),
            httpRecords: value.httpRecords.map(item => ({ ...item, path: pathShape(item.path), requestShape: { ...item.requestShape, path: pathShape(item.requestShape.path) } })) };
        // Named from the paths as they now are, so the title can't keep part of one.
        const plain = new RegExp(terms.map(literal).join("|"), "giu"), named = (item, name) => ({ ...item, [name]: item[name].replace(plain, "[manual redaction]") });
        return { ...next, title: technicalTitle(next.toolCalls.map(call => named(call, "tool")), next.graphActivities.map(activity => named(activity, "evidenceLevel"))) };
    }
    function facts(value, key) {
        if (!terms.length || !value) return value;
        return freezeEvaluationFacts({ ...value, patterns: value.patterns.map(entry => {
            const endpoints = entry.pattern.display.endpoints;
            if (!endpoints.some(item => matches(item.pathTemplate) || item.queryKeys.some(matches))) return entry;
            const shown = endpoints.map(item => {
                const next = normalizeEndpoint({ path: path(item.pathTemplate), query: item.queryKeys.map(name => ({ key: matches(name) ? "{query-key}" : name })) },
                    { method: item.method, apiVersion: item.apiVersion });
                return { ...item, pathTemplate: next.path, queryKeys: next.queryShape };
            });
            // The original key is a plain hash of the path, so a guessed word could be checked against it.
            return { ...entry, pattern: { ...entry.pattern, key: createHmac("sha256", key).update(entry.pattern.key).digest("hex"),
                display: { ...entry.pattern.display, endpoints: shown } } };
        }) });
    }
    // A period report's paths, with its result facts already settled by `results`.
    function period(value, key, results) {
        if (!value) return value;
        const periods = Object.fromEntries(Object.entries(value.periods).map(([name, side]) => [name, { ...side, facts: facts(side.facts, key),
            ...(side.resultFacts ? { resultFacts: results(side.resultFacts) } : {}) }]));
        return { ...value, periods, ...(value.definitions.layer === "tool" && value.resultComparison
            ? { resultComparison: compareReportResultFacts(periods.baseline.resultFacts, periods.later.resultFacts) } : {}) };
    }
    return { matches, record, facts, period };
}

// The recorded names a report shows as they are, with the words that say what each one is.
function recordedNames(snapshot) {
    const names = new Map(), add = (kind, value) => { if (typeof value === "string" && value && !names.has(value)) names.set(value, kind); };
    const sides = Object.values(snapshot.periodComparison?.periods ?? {});
    for (const facts of [snapshot.resultFacts, ...sides.map(side => side.resultFacts)]) for (const call of facts?.calls ?? []) {
        add("tool name", call.tool);
        for (const item of call.observations.flatMap(value => [value, ...value.returnedEntries ?? []])) {
            for (const status of [item.statusCode, item.errorStatusCode, ...Object.values(item.statusConflict ?? {})]) if (status >= 100) add("status", String(status));
        }
    }
    for (const status of failedCallStatuses(snapshot.failedCalls?.calls)) add("status", status);
    for (const row of sides.flatMap(side => side.rows)) { add("tool name", row.tool); for (const service of row.services) add("service name", service); }
    for (const call of snapshot.records.flatMap(record => record.toolCalls)) add("tool name", call.tool);
    for (const facts of [snapshot.evaluationFacts, ...sides.map(side => side.facts)]) for (const group of facts?.serviceInvolvement?.groups ?? []) {
        add("service name", serviceCategories.describe(group.service).label); add("service name", group.service);
    }
    for (const label of [...snapshot.summary.services, ...snapshot.reportPopulation?.focus.services ?? []]) add("service name", label);
    for (const usage of Object.values(snapshot.usageFacts?.cohorts ?? {})) {
        for (const model of usage.models ?? []) add("model name", model.model);
        for (const group of usage.groups ?? []) add(usage.question === "tool" ? "tool name" : "model name", group.label);
    }
    for (const [id, name] of Object.entries(snapshot.periodComparison?.selection.modelNames ?? {})) { add("model name", name); add("model name", id); }
    add("preparation time", snapshot.preparedAtDisplay); add("preparation time", snapshot.preparedAt);
    add("time zone", time.label(snapshot.timeContext)); add("time zone", snapshot.timeContext.timeZone);
    for (const range of [snapshot.dateSelection, snapshot.dateRange, ...sides.flatMap(side => [side.range, side.dateRange])]) for (const date of [range?.from, range?.to]) {
        if (typeof date !== "string") continue;
        add("report dates", date);
        if (!date.includes("T")) for (const full of [false, true]) add("report dates", time.formatDate(date, snapshot.timeContext, full));
    }
    return [...names].map(([value, kind]) => ({ kind, value })).sort((a, b) => b.value.length - a.value.length);
}

const escapeHtml = value => value.replace(/[&<>"']/g, character => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]);
const parts = html => html.split(/(<style[\s\S]*?<\/style>|<[^>]*>)/);
const visible = html => parts(html).map(part => !part.startsWith("<") ? part : (part.match(/\s(?:aria-label|title|data-label)="[^"]*"/g) ?? []).join(" ")).join("\n");
const bounded = value => new RegExp(`(?<![\\p{L}\\p{N}])${literal(value)}(?![\\p{L}\\p{N}])`, "gu");

// Takes the names a hidden word is part of out of the readable files. The JSON and manifest files keep them: WIRE counts
// by them and checks a saved report with them.
export function leaveOutNames(snapshot, hide, { html, markdown }) {
    for (const { value } of recordedNames(snapshot).filter(name => hide.matches(name.value))) {
        const plain = bounded(escapeHtml(value));
        html = parts(html).map(part => part.startsWith("<style") ? part : !part.startsWith("<") ? part.replace(plain, LEFT_OUT)
            : part.replace(/(\s(?:aria-label|title|data-label)=")([^"]*)(")/g, (_all, start, text, end) => start + text.replace(plain, LEFT_OUT) + end)).join("");
        for (const form of new Set([escapeHtml(value), escapeHtml(value).replace(/[\\`*_#[\]{}|]/g, "\\$&")])) markdown = markdown?.replace(bounded(form), LEFT_OUT);
    }
    return { html, markdown };
}

// Where a hidden word still is once a report is prepared, for the page to say before Save. Never part of the files.
export function remainingWords(terms, snapshot, files, html) {
    const text = visible(html).replaceAll(snapshot.bundleId, " "), names = recordedNames(snapshot);
    const kept = [["json", "product-report.json"], ["manifest", "coverage-and-redaction-manifest.json"]].filter(([, name]) => files[name] !== undefined);
    return terms.flatMap(term => {
        const pattern = new RegExp(literal(term), "iu"), escaped = value => JSON.stringify(value).slice(1, -1);
        const held = names.filter(({ value }) => pattern.test(value) && kept.some(([, name]) => files[name].includes(escaped(value))));
        const wording = new RegExp(literal(escapeHtml(term)), "iu").test(text);
        return held.length || wording ? [{ term, names: held, wording,
            files: kept.filter(([, name]) => held.some(({ value }) => files[name].includes(escaped(value)))).map(([kind]) => kind) }] : [];
    });
}
