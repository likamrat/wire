import { createHmac } from "node:crypto";
import { normalizeEndpoint } from "./analytics.mjs";
import { freezeEvaluationFacts } from "./report-facts.mjs";
import { freezeReportResultFacts, compareReportResultFacts, hasRecordedErrorDetail } from "./report-result-facts.mjs";
import { serviceCategories } from "./service-categories.mjs";
import { time } from "./time.mjs";

const LEFT_OUT = "[left out]";
const literal = term => term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// The words a person hides, applied to everything a report copies from the record. Recorded names WIRE counts by, such as
// tools and services, can't be changed; remainingWords() names those instead.
export function createWordHider(terms) {
    const pattern = terms.length ? new RegExp(terms.map(literal).join("|"), "giu") : null;
    const matches = value => Boolean(pattern) && typeof value === "string" && value.search(pattern) >= 0;
    // A path loses every part the word touches; the rest still says which operation it was.
    function path(value, placeholder = "{id}") {
        if (!matches(value)) return value;
        const ranges = [...value.matchAll(pattern)].map(match => [match.index, match.index + match[0].length]);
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
        if (!pattern) return value;
        const text = value.title.replace(pattern, "[manual redaction]");
        return { ...value, title: text,
            toolCalls: value.toolCalls.map(call => ({ ...call, requestedApiPath: pathShape(call.requestedApiPath),
                requestArgs: Object.fromEntries(Object.entries(call.requestArgs).map(([name, item]) => [name,
                    Array.isArray(item) ? item.map(pathShape) : pathShape(item)])) })),
            graphActivities: value.graphActivities.map(activity => ({ ...activity, endpoint: endpoint(activity.endpoint) })),
            httpRecords: value.httpRecords.map(item => ({ ...item, path: pathShape(item.path), requestShape: { ...item.requestShape, path: pathShape(item.requestShape.path) } })) };
    }
    function facts(value, key) {
        if (!pattern || !value) return value;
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
    function results(value) {
        if (!pattern || !value) return value;
        const code = item => item.errorCode !== null && matches(String(item.errorCode)) ? { ...item, errorCode: null, errorCodeStatus: "withheld" } : item;
        return freezeReportResultFacts(value.calls.map(call => ({ ...call, observations: call.observations.map(observation => {
            const next = { ...code(observation), returnedEntries: observation.returnedEntries?.map(code) ?? null };
            if (hasRecordedErrorDetail(next) || next.returnedEntries?.some(hasRecordedErrorDetail)) next.errorDetailVersion = 1;
            return next;
        }) })), value.namespace);
    }
    function period(value, key) {
        if (!pattern || !value) return value;
        const periods = Object.fromEntries(Object.entries(value.periods).map(([name, side]) => [name, { ...side, facts: facts(side.facts, key),
            ...(side.resultFacts ? { resultFacts: results(side.resultFacts) } : {}) }]));
        return { ...value, periods, ...(value.definitions.layer === "tool" && value.resultComparison
            ? { resultComparison: compareReportResultFacts(periods.baseline.resultFacts, periods.later.resultFacts) } : {}) };
    }
    return { matches, path, record, facts, results, period };
}

// The recorded names a report shows as they are, with the words that say what each one is.
function recordedNames(snapshot) {
    const names = new Map(), add = (kind, value) => { if (typeof value === "string" && value && !names.has(value)) names.set(value, kind); };
    const sides = Object.values(snapshot.periodComparison?.periods ?? {});
    for (const facts of [snapshot.resultFacts, ...sides.map(side => side.resultFacts)]) for (const call of facts?.calls ?? []) {
        add("tool name", call.tool);
        for (const item of call.observations.flatMap(value => [value, ...value.returnedEntries ?? []])) {
            for (const status of [item.statusCode, item.errorStatusCode]) if (status) add("status", String(status));
        }
    }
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
    for (const item of (snapshot.failedCalls?.calls ?? []).flatMap(call => call.rows)) if (item.name === "startedAt" && item.value) add("start time", item.text);
    add("preparation time", snapshot.preparedAtDisplay);
    add("time zone", time.label(snapshot.timeContext));
    return [...names].map(([value, kind]) => ({ kind, value })).sort((a, b) => b.value.length - a.value.length);
}

const escapeHtml = value => value.replace(/[&<>"']/g, character => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]);
const parts = html => html.split(/(<style[\s\S]*?<\/style>|<[^>]*>)/);
const visible = html => parts(html).map(part => !part.startsWith("<") ? part : (part.match(/\s(?:aria-label|title|data-label)="[^"]*"/g) ?? []).join(" ")).join("\n");
const bounded = value => new RegExp(`(?<![\\p{L}\\p{N}])${literal(value)}(?![\\p{L}\\p{N}])`, "gu");

// Leaves recorded names out of the readable files. The facts stay as recorded in the JSON and manifest files.
export function leaveOutNames(snapshot, chosen, { html, markdown }) {
    const names = recordedNames(snapshot).filter(name => chosen.includes(name.value)).map(name => name.value);
    for (const value of names) {
        const plain = bounded(escapeHtml(value));
        html = parts(html).map(part => part.startsWith("<style") ? part : !part.startsWith("<") ? part.replace(plain, LEFT_OUT)
            : part.replace(/(\s(?:aria-label|title|data-label)=")([^"]*)(")/g, (_all, start, text, end) => start + text.replace(plain, LEFT_OUT) + end)).join("");
        for (const form of new Set([escapeHtml(value), escapeHtml(value).replace(/[\\`*_#[\]{}|]/g, "\\$&")])) markdown = markdown?.replace(bounded(form), LEFT_OUT);
    }
    return { html, markdown };
}

// What a person asked to hide that the report still shows, for the page to say before Save. Never part of the files.
export function remainingWords(terms, snapshot, { html, formats }) {
    const text = visible(html), names = recordedNames(snapshot), json = JSON.stringify(snapshot);
    return terms.flatMap(term => {
        const pattern = new RegExp(literal(term), "iu");
        const facts = names.filter(({ value }) => pattern.test(value) && (bounded(escapeHtml(value)).test(text) || json.includes(JSON.stringify(value).slice(1, -1))))
            .map(name => ({ ...name, readable: bounded(escapeHtml(name.value)).test(text) }));
        const rest = facts.reduce((left, name) => left.replace(bounded(escapeHtml(name.value)), " "), text);
        const wording = new RegExp(literal(escapeHtml(term)), "iu").test(rest);
        return facts.length || wording ? [{ term, facts, wording, json: formats.includes("json") }] : [];
    });
}
