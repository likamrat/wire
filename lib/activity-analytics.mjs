import { buildAnalytics as buildCoreAnalytics, buildAnalyticsRows, OUTCOMES } from "./analytics.mjs";
import { classifyWorkload, OFFICE_WORKLOADS, validateGraphActivity, normalizeGraphEndpoint } from "./graph-history.mjs";
import { time } from "./time.mjs";
import { promptAuthorship } from "./prompt-authorship.mjs";
import { serviceCategories } from "./service-categories.mjs";
import { createActivityProjection } from "./activity-projection.mjs";
import { retainedSourceIds, retainedSourceId, retainedSelection, chatOrigin } from "./retained-population.mjs";
import { SOURCE_ORIGINS } from "./cli-sources.mjs";
import { createControlHelp } from "./control-help.mjs";
import { createRecordedResults } from "../web/recorded-results.mjs";
import { callAdvice } from "./call-advice.mjs";
import { responseModelAttribution } from "./interaction-model.mjs";
import { validModelSelection, validFailureReasonSelection } from "./analytics-input.mjs";
import { callFactsReading, chatSetupReading, summarizeCopilotFacts } from "../web/copilot-facts.mjs";
import { fetchPatternReadings, summarizeFetchPatterns } from "../web/fetch-patterns.mjs";
import { historyTrims, rowRunFacts, callAgentReading, summarizeRunFacts } from "../web/run-facts.mjs";

const controlHelp = createControlHelp(serviceCategories), recordedResults = createRecordedResults({ screen: true });
const EXTRA_LAYERS = ["direct-request", "recorded-http", "code-reference"];
const LABELS = {
    tool: "Work IQ activity", "reported-api": "Results reported by Work IQ", http: "Live captured Graph responses",
    "direct-request": "Recorded direct Graph requests", "recorded-http": "Graph status visible in recorded output", "code-reference": "Graph code references (not executions)",
};
const validStatus = (v) => Number.isInteger(v) && v >= 100 && v <= 599;
const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const identity = (kind, values) => `${kind}:${JSON.stringify(values)}`;
const dateValue = (v) => typeof v === "string" && Number.isFinite(Date.parse(v)) ? new Date(v).toISOString() : null;
const outcome = (s) => !validStatus(s) ? "unknown" : s >= 200 && s < 300 ? "success" : s >= 400 ? "failure" : "other";
const unique = (items) => [...new Set(items)];

const projection = createActivityProjection(time, serviceCategories, OUTCOMES);
export const summarizeActivityRows = projection.summarize;

function graphRows(scenarios, layer, exclusions) {
    const found = new Map();
    for (const s of scenarios) for (const a of s.graphActivities ?? []) {
        if (s.sample || s.synthetic || a.synthetic) { exclusions.synthetic++; continue; }
        validateGraphActivity(a);
        if (!a.activityId || !s.sourceSessionId) { exclusions.unidentifiable++; continue; }
        const code = a.evidenceLevel === "code-reference";
        if (layer === "code-reference" ? !code : code) continue;
        if (layer === "recorded-http" && (a.evidenceLevel !== "output-visible-http" || !validStatus(a.httpStatus))) continue;
        const id = identity("graph-activity", [s.sourceSessionId, a.activityId]);
        if (found.has(id)) { exclusions.duplicateRecords++; continue; }
        const endpoint = normalizeGraphEndpoint(a);
        const status = a.evidenceLevel === "output-visible-http" && validStatus(a.httpStatus) ? a.httpStatus : null;
        found.set(id, {
            id, activityId: a.activityId, scenarioId: s.scenarioId, scenarioIds: [s.scenarioId],
            sourceSessionId: s.sourceSessionId, projectId: s.projectId ?? null, toolCallId: a.toolCallId ?? null,
            startedAt: dateValue(a.startedAt), durationMs: null, tool: ["shell", "graph-mcp", "script-reference"].includes(a.tool) ? a.tool : "script-reference",
            endpoint, outcome: outcome(status), status, workload: classifyWorkload(endpoint),
            scope: s.isLegacy || s.collectionInactive ? "legacy" : "history", archiveVerified: Boolean(s.sourceEligibility) && !s.collectionInactive,
            identityBasis: "source-session-and-graph-activity", activityType: code ? "code-reference" : status !== null ? "recorded-http" : "direct-request",
            evidenceLevel: a.evidenceLevel, requestCount: null, countUnit: "recorded-request-site",
            confidence: a.confidence, fallback: a.fallback ?? { association: "none", precedingWorkIqCallIds: [], causeProven: false },
            evidenceRefs: a.evidenceRefs ?? [], targetCount: 1, targets: [endpoint],
        });
    }
    return [...found.values()];
}

export function projectPromptOrigins(records) {
    const identity = promptAuthorship.interactionIdentity;
    const actorsByOrigin = input => {
        const groups = new Map();
        for (const record of input) {
            const key = identity(record);
            if (!groups.has(key)) groups.set(key, new Set());
            groups.get(key).add(promptAuthorship.read(record.userPrompt).actor);
        }
        return groups;
    };
    const legacy = records;
    if (![...actorsByOrigin(legacy).values()].some(actors => actors.size > 1)) return records;
    const owners = new Set([
        ...buildAnalyticsRows(legacy, { layer: "tool", filters: { scope: "all" } }),
        ...buildAnalyticsRows(legacy, { layer: "http", filters: { scope: "all" } }),
        ...graphRows(legacy, "direct-request", { synthetic: 0, unidentifiable: 0, duplicateRecords: 0 }),
        ...graphRows(legacy, "code-reference", { synthetic: 0, unidentifiable: 0, duplicateRecords: 0 }),
    ].map(row => row.scenarioId));
    // Duplicate-only legacy copies cannot overrule the canonical evidence owner.
    const disputed = new Set([...actorsByOrigin(legacy.filter(record => owners.has(record.scenarioId)))]
        .filter(([, actors]) => actors.size > 1).map(([key]) => key));
    return records.map(record => disputed.has(identity(record))
        ? { ...record, userPrompt: { ...record.userPrompt, authorship: { actor: "unknown", basis: "conflicting-source" } } }
        : record);
}

function activityRows(scenarios, layer, coreRows, exclusions) {
    const canonicalRows = coreRows ? coreRows.map(r => {
        const classified = classifyWorkload(r.endpoint, r.tool, r.targets ?? []);
        return {
            ...r, workload: (layer === "tool" ? serviceCategories.operation(r.tool)?.category : null)
                // Asked Copilot describes a tool call; a returned API entry without a target keeps its unidentified service.
                ?? (classified === "Copilot" && layer !== "tool" ? "Unknown" : classified),
            activityType: layer === "http" ? "captured-http" : "workiq",
            evidenceLevel: layer === "http" ? "captured-live-http" : "workiq-intermediary",
        };
    }) : graphRows(scenarios, layer, exclusions);
    const owners = new Map(scenarios.map(record => [record.scenarioId, record.userPrompt]));
    const sources = new Map(scenarios.map(record => [record.scenarioId, retainedSourceId(record)]));
    const origins = new Map(scenarios.map(record => [record.scenarioId, chatOrigin(record)]));
    const chatStates = new Map(scenarios.map(record => [record.scenarioId, ["archived", "deleted"].includes(record.chatState) ? record.chatState : "active"]));
    const recordedCalls = new Map(layer === "tool" ? scenarios.flatMap(record => (record.toolCalls ?? [])
        .filter(call => call?.toolCallId && call.failureEvidence).map(call => [`${record.scenarioId}\n${call.toolCallId}`, call])) : []);
    const allCalls = new Map(layer === "tool" ? scenarios.flatMap(record => (record.toolCalls ?? [])
        .filter(call => call?.toolCallId).map(call => [`${record.scenarioId}\n${call.toolCallId}`, call])) : []);
    const records = new Map(scenarios.map(record => [record.scenarioId, record]));
    // Paging and repeated fetches are read across one request's calls, once per request.
    const patterns = new Map();
    const fetchPattern = row => {
        if (!patterns.has(row.scenarioId)) patterns.set(row.scenarioId, fetchPatternReadings(records.get(row.scenarioId), { historyTrims }));
        return patterns.get(row.scenarioId).get(row.toolCallId) ?? null;
    };
    const attribute = responseModelAttribution(scenarios);
    const responseModel = row => {
        const record = records.get(row.scenarioId);
        if (!record) return { model: null, basis: "not-recorded" };
        const call = row.toolCallId ? record.toolCalls?.find(item => item.toolCallId === row.toolCallId) : null;
        return attribute(record, call ?? null);
    };
    const runRows = new Map();
    return [...canonicalRows.map(row => {
        const model = responseModel(row);
        return {
            ...row, sourceId: sources.get(row.scenarioId) ?? null,
            ...(sources.get(row.scenarioId) === "github-copilot" ? { sourceOrigin: origins.get(row.scenarioId), chatState: chatStates.get(row.scenarioId) } : {}),
            promptAuthor: promptAuthorship.read(owners.get(row.scenarioId)).actor,
            responseModel: model.model, responseModelBasis: model.basis,
            countUnit: row.countUnit ?? (layer === "tool" ? "workiq-tool-call" : layer === "reported-api" ? "workiq-returned-result-entry" : layer),
            serviceAssociation: serviceCategories.associate(row, layer, classifyWorkload),
        };
    }).map(row => {
        const failed = row.outcome === "failure" ? recordedCalls.get(`${row.scenarioId}\n${row.toolCallId}`) : null;
        // The card's own failure kind (Throttled, Timed out, ...) from the shared reader; never inferred here.
        const classed = layer === "tool" && row.outcome === "failure" ? recordedResults.failureClass(failed) : null;
        const reading = failed ? recordedResults.recordedFailure(failed) : null;
        // Copilot's own facts for the call, one reading for every surface. Absent: WIRE read the call before it kept them.
        const facts = layer === "tool" ? callFactsReading(allCalls.get(`${row.scenarioId}\n${row.toolCallId}`)) : null;
        const pattern = layer === "tool" && row.toolCallId ? fetchPattern(row) : null;
        return { ...row, serviceReading: serviceCategories.reading(row, layer),
            ...(facts?.kept ? { copilotFacts: facts } : {}),
            ...(pattern ? { fetchPattern: pattern } : {}),
            // The chat's start setup, so a period's reading counts each chat once (and a visible-only count can too).
            ...(layer === "tool" ? { chatSetup: (({ kept, copilotVersion = null, reasoningEffort = null }) => ({ kept, copilotVersion, reasoningEffort }))(chatSetupReading(records.get(row.scenarioId))) } : {}),
            // How the request ran (its ending, who ended it, trims, model switches) and which agent ran this call.
            ...(layer === "tool" ? { runFacts: runRows.get(row.scenarioId) ?? runRows.set(row.scenarioId, rowRunFacts(records.get(row.scenarioId))).get(row.scenarioId),
                agent: callAgentReading(allCalls.get(`${row.scenarioId}\n${row.toolCallId}`)) } : {}),
            ...(layer === "tool" && row.outcome !== "success" ? { advice: callAdvice(allCalls.get(`${row.scenarioId}\n${row.toolCallId}`)) } : {}),
            ...(failed ? { failureReading: reading } : {}),
            ...(classed ? { failureReason: failureReasonId(row.tool, classed.kind), failureKind: classed.kind, failureTitle: classed.title,
                failureKindTitle: recordedResults.failureKindTitle(classed.kind), failureCode: classed.code, failureBasis: classed.basis } : {}) };
    })];
}

export function failureReasonId(tool, kind) { return `${tool ?? ""}|${kind}`; }
// Calls per tool, most calls first; equal counts keep the order the tools were first seen.
function toolCallCounts(rows) {
    const counts = new Map();
    for (const row of rows) counts.set(row.tool ?? null, (counts.get(row.tool ?? null) ?? 0) + 1);
    return [...counts].map(([tool, calls], order) => ({ tool, calls, order }))
        .sort((a, b) => b.calls - a.calls || a.order - b.order).map(({ tool, calls }) => ({ tool, calls }));
}
function analyzeActivity(scenarios, options = {}, rowsOnly = false) {
    if (!Array.isArray(scenarios)) throw new TypeError("scenarios must be an array.");
    scenarios = projectPromptOrigins(scenarios);
    const layer = options.layer ?? "tool";
    const by = options.groupBy ?? "workload";
    const bucket = options.bucket ?? "day";
    if (options.timelineFrom !== undefined) time.calendar(options.timelineFrom);
    const filters = options.filters ?? {};
    if (filters.sources !== undefined && (!Array.isArray(filters.sources) || filters.sources.length > 3
        || new Set(filters.sources).size !== filters.sources.length || filters.sources.some(value => !retainedSourceIds().includes(value)))) throw new TypeError("Unknown source selection.");
    if (filters.origins !== undefined && (!Array.isArray(filters.origins) || !filters.origins.length || filters.origins.length > SOURCE_ORIGINS.length
        || new Set(filters.origins).size !== filters.origins.length || filters.origins.some(value => !SOURCE_ORIGINS.includes(value)))) throw new TypeError("Unknown source origin selection.");
    if (filters.chatStates !== undefined && (!Array.isArray(filters.chatStates) || !filters.chatStates.length || filters.chatStates.length > 3
        || new Set(filters.chatStates).size !== filters.chatStates.length || filters.chatStates.some(value => !["active", "archived", "deleted"].includes(value)))) throw new TypeError("Unknown chat state selection.");
    let timeContext, dateRange;
    try {
        timeContext = time.normalize(options.timeContext);
        dateRange = time.range(filters, timeContext.timeZone);
    } catch (error) { throw new TypeError(error.message, { cause: error }); }
    const limit = options.limit ?? 10;
    if (!["tool", "reported-api", "http", ...EXTRA_LAYERS].includes(layer)) throw new TypeError("Unsupported activity layer.");
    if (!["endpoint", "tool", "service", "workload"].includes(by)) throw new TypeError("Unsupported activity grouping.");
    if (!["day", "week", "month"].includes(bucket)) throw new TypeError("Unsupported time bucket.");
    if (!Number.isSafeInteger(limit) || limit < 1) throw new TypeError("limit must be positive.");
    if (filters.scope !== undefined && !["history", "all", "legacy", "recorded", "direct-http"].includes(filters.scope)) throw new TypeError("Unknown source scope.");
    if (filters.includeMetadata !== undefined && typeof filters.includeMetadata !== "boolean") throw new TypeError("includeMetadata must be boolean.");
    if (filters.includeMissingService !== undefined && typeof filters.includeMissingService !== "boolean") throw new TypeError("includeMissingService must be boolean.");
    for (const k of ["workloads", "services", "activityTypes", "sourceSessionIds", "projectIds", "tools", "outcomes", "endpoints"]) if (filters[k] !== undefined && !Array.isArray(filters[k])) throw new TypeError(`${k} must be an array.`);
    if (filters.workloads?.some((w) => !OFFICE_WORKLOADS.includes(w)) || filters.services?.some((w) => !OFFICE_WORKLOADS.includes(w))) throw new TypeError("Unknown workload filter.");
    if (layer !== "tool" && (filters.workloads?.includes("Discovery") || filters.services?.includes("Discovery"))) throw new TypeError("Discovery applies only to Work IQ tool calls, not API-service evidence.");
    if (filters.outcomes?.some((v) => !OUTCOMES.includes(v)) || filters.activityTypes?.some((v) => !["workiq", "direct-request", "recorded-http", "captured-http", "code-reference"].includes(v))) throw new TypeError("Unknown activity/result filter.");
    if (!promptAuthorship.validSelection(filters.promptAuthors)) throw new TypeError("Choose at least one supported prompt author.");
    if (filters.models !== undefined && !validModelSelection(filters.models)) throw new TypeError("Choose between 1 and 20 recorded response models.");
    if (filters.failureReasons !== undefined && !validFailureReasonSelection(filters.failureReasons)) throw new TypeError("Choose between 1 and 20 recorded failure reasons.");
    if (filters.failureReasons !== undefined && layer !== "tool") throw new TypeError("Failure reasons apply only to Work IQ tool calls.");
    const exclusions = { synthetic: 0, unidentifiable: 0, duplicateRecords: 0, filteredOut: 0, metadataExcluded: 0 };
    const core = EXTRA_LAYERS.includes(layer) ? null : buildCoreAnalytics(scenarios, { layer, groupBy: "endpoint", filters: { scope: filters.scope ?? "all" }, limit, copies: options.copies });
    const allRows = activityRows(scenarios, layer, core?.rows, exclusions);
    const rows = allRows.filter((r) => projection.selected(r, { ...filters, ...dateRange })).sort((a, b) => compare(a.id, b.id));
    exclusions.filteredOut = allRows.length - rows.length;
    exclusions.metadataExcluded = filters.includeMetadata === true ? 0 : allRows.filter((r) => r.workload === "Platform metadata").length;
    if (rowsOnly) {
        retainedSelection(scenarios, rows, { ...filters, ...dateRange }, projection, layer);
        return { rows, exclusions: core ? { ...core.exclusions, filteredOut: exclusions.filteredOut, metadataExcluded: exclusions.metadataExcluded } : exclusions };
    }
    const facetRows = allRows.filter((r) => projection.selected(r, { ...filters, ...dateRange, outcomes: undefined }));
    const resultFacet = {
        scope: "before-outcome",
        totals: summarizeActivityRows(facetRows), rows: facetRows,
    };
    // Listed before the outcome and reason choices, so choosing one reason keeps the others visible.
    const failureRows = layer === "tool" ? filters.failureReasons
        ? allRows.filter((r) => projection.selected(r, { ...filters, ...dateRange, outcomes: undefined, failureReasons: undefined })) : facetRows : null;
    const failureReasons = failureRows ? projection.failureReasons(failureRows) : null;
    // Every tool those calls used, so a tool that never failed still appears as an empty row beside the ones that did.
    const failureTools = failureRows ? toolCallCounts(failureRows) : null;
    const warnings = [...(core?.warnings ?? [])];
    if (EXTRA_LAYERS.includes(layer)) warnings.push({ code: "recorded-sites-not-wire-counts", count: rows.length, message: "Counts are distinct recorded request sites, not measured HTTP executions. Loops, retries, dynamic targets and unlogged scripts are not reconstructed. Recorded-status is a subset of direct-request; never add the layers." });
    if (rows.some((r) => !r.startedAt)) warnings.push({ code: "undated-activity", count: rows.filter((r) => !r.startedAt).length, message: "Undated records are omitted from the time chart; no timestamp is invented." });
    exclusions.filteredOut = allRows.length - rows.length;
    exclusions.metadataExcluded = filters.includeMetadata === true ? 0 : allRows.filter((r) => r.workload === "Platform metadata").length;
    if (exclusions.metadataExcluded) warnings.push({ code: "metadata-excluded", count: exclusions.metadataExcluded, message: "Platform metadata demonstrations are hidden from the personal Office view. Enable metadata to inspect them." });
    const unit = core?.unit ?? (layer === "code-reference" ? "Graph code references" : "recorded Graph request sites");
    // Recompute API coverage with the same selected source/tool/date filters, not result outcome.
    let apiCoverage = core?.apiCoverage ?? null;
    if (layer === "reported-api") {
        const toolSlice = buildActivitySelection(scenarios, { ...options, layer: "tool", groupBy: "workload",
            filters: { ...filters, workloads: undefined, services: undefined, outcomes: undefined, endpoints: undefined, activityTypes: undefined } });
        const resultsByCall = new Map();
        for (const row of allRows) {
            if (!resultsByCall.has(row.parentCallId)) resultsByCall.set(row.parentCallId, []);
            resultsByCall.get(row.parentCallId).push(row);
        }
        const eligibleIds = new Set(toolSlice.rows.filter(row => {
            const results = resultsByCall.get(row.id) ?? [];
            const categoryMatch = candidate => !filters.workloads?.length || filters.workloads.includes(candidate.workload);
            const candidates = row.workload === "Discovery" ? results.length ? results : [{
                ...row, workload: "Unknown",
                serviceAssociation: serviceCategories.associate({ tool: row.tool }, "reported-api", classifyWorkload),
            }] : [row, ...results];
            return candidates.some(candidate => categoryMatch(candidate) && projection.serviceSelected(candidate, filters));
        }).map(row => row.id));
        apiCoverage = projection.apiCoverage(toolSlice.rows.filter(row => eligibleIds.has(row.id)).map(row => {
            const results = resultsByCall.get(row.id) ?? [];
            return { id: row.id, scenarioId: row.scenarioId, resultIds: results.map(result => result.id),
                numericStatusIds: results.filter(result => validStatus(result.status)).map(result => result.id) };
        }), rows);
    }
    const projected = projection.project(rows, { groupBy: by, limit, bucket, filters, timeContext, dateRange, timelineFrom: options.timelineFrom }, scenarios);
    // Choosing only chats WIRE still collects leaves out the others (and early-WIRE copies). Count what the same
    // filters would add with all activity, so Analyze can say what it isn't counting.
    let uncounted = null;
    if (core && filters.scope === "history") {
        const counted = new Set(rows.map(row => row.id));
        const allCore = buildCoreAnalytics(scenarios, { layer, groupBy: "endpoint", filters: { scope: "all" }, limit });
        const extra = activityRows(scenarios, layer, allCore.rows, { synthetic: 0, unidentifiable: 0, duplicateRecords: 0, filteredOut: 0, metadataExcluded: 0 })
            .filter(row => !counted.has(row.id) && projection.selected(row, { ...filters, ...dateRange, scope: "all" }));
        if (extra.length) uncounted = { count: extra.length, interactions: new Set(extra.map(row => row.scenarioId)).size };
    }
    // One plain reading per category present, keyed by its category ID, for callers that show grouped counts outside WIRE.
    const serviceReadings = Object.fromEntries(projected.workloadGroups.map(group => [group.label,
        serviceCategories.groupReading(group.label, rows.filter(row => row.workload === group.label), layer)]));
    // The same plain outcome wording the screen uses, so "unknown" and "other" never reach a reader as bare IDs.
    const resultNames = recordedResults.labels(layer);
    const outcomeReadings = Object.fromEntries(OUTCOMES.map(key => [key, { label: layer === "code-reference" ? "Execution not observed" : resultNames[key],
        description: controlHelp.resultMeaning(key, layer) }]));
    return {
        ...core, schemaVersion: 2, layer, label: LABELS[layer], unit, groupBy: by,
        ...projected, serviceReadings, outcomeReadings,
        resultFacet, apiCoverage, uncounted, failureReasons, failureTools,
        responseModels: layer === "tool" ? projection.responseModels(rows) : null,
        // Copilot's own facts over the selected calls and their chats: saved to a file, chat fullness, failure type, version and effort.
        copilotFacts: layer === "tool" ? summarizeCopilotFacts(rows) : null,
        // Next-page markers and repeated fetches within a request, over the selected calls.
        fetchPatterns: layer === "tool" ? summarizeFetchPatterns(rows) : null,
        runFacts: layer === "tool" ? summarizeRunFacts(rows) : null,
        population: retainedSelection(scenarios, rows, { ...filters, ...dateRange }, projection, layer),
        httpCoverage: layer === "http" ? { observedResponseCount: rows.filter((r) => r.observedGraphHttp).length, noResponseRecordCount: rows.filter((r) => !r.observedGraphHttp).length } : null,
        timeContext, dateRange,
        filterOptions: {
            sources: retainedSourceIds(),
            origins: SOURCE_ORIGINS.filter(origin => allRows.some(row => row.sourceOrigin === origin)),
            tools: unique(allRows.map((r) => r.tool).filter(Boolean)).sort(), sourceSessionIds: unique([
                ...allRows.map((r) => r.sourceSessionId),
            ].filter(Boolean)).sort(),
            projectIds: unique(allRows.map((r) => r.projectId)),
            workloads: OFFICE_WORKLOADS.filter(value => layer === "tool" || value !== "Discovery"),
            services: OFFICE_WORKLOADS.filter(value => layer === "tool" || value !== "Discovery"),
            activityTypes: ["workiq", "direct-request", "recorded-http", "captured-http", "code-reference"],
            endpoints: unique(allRows.map((r) => r.endpoint.id)).map((id) => { const e = allRows.find((r) => r.endpoint.id === id).endpoint; return { id, label: e.label }; }),
            outcomes: [...OUTCOMES], scopes: ["history", "all", "legacy"],
            promptAuthors: [...promptAuthorship.actors],
            models: unique(allRows.map(r => r.responseModel).filter(Boolean)).sort(),
        },
        warnings, exclusions: core ? { ...core.exclusions, filteredOut: exclusions.filteredOut, metadataExcluded: exclusions.metadataExcluded } : exclusions,
        denominatorNote: core?.denominatorNote ?? "Unique source chat + recorded request site. Code references and unknown wire executions are separate; no cross-layer sum.",
    };
}

export function buildActivityAnalytics(scenarios, options = {}) { return analyzeActivity(scenarios, options); }
export function buildActivitySelection(scenarios, options = {}) { return analyzeActivity(scenarios, options, true); }
export const buildAnalytics = buildActivityAnalytics;

// One unfiltered canonical context per snapshot, never one fetch per request.
// Retain only the attribution fields needed to connect the full journey to a slice.
export function buildRequestActivity(scenarios) {
    scenarios = projectPromptOrigins(scenarios);
    const filters = { scope: "all", includeMetadata: true };
    return Object.fromEntries(["tool", "reported-api", "direct-request", "recorded-http", "http", "code-reference"].map(layer => {
        const coreRows = EXTRA_LAYERS.includes(layer) ? null : buildAnalyticsRows(scenarios, { layer, filters: { scope: "all" } });
        const rows = activityRows(scenarios, layer, coreRows, { synthetic: 0, unidentifiable: 0, duplicateRecords: 0 })
            .filter(row => projection.selected(row, filters)).sort((a, b) => compare(a.id, b.id));
        // Keep full-analytics population validation without computing its unused charts.
        retainedSelection(scenarios, rows, filters, projection, layer);
        return [layer, rows.map(({ id, scenarioId, scenarioIds, sourceSessionId, sourceId, sourceOrigin, sourceScope, toolCallId, tool, activityId, recordId, parentCallId, observationKey, resultIndex, outcome, status, workload, endpoint, serviceAssociation, countUnit }) =>
            ({ id, scenarioId, scenarioIds, sourceSessionId, sourceId, sourceOrigin, sourceScope, toolCallId, tool, activityId, recordId, parentCallId, observationKey, resultIndex, outcome, status, workload, endpoint, serviceAssociation, countUnit }))];
    }));
}

export function getActivityDrilldown(analytics, id) {
    const group = id === "group:other" ? analytics.otherGroup : [...analytics.groups, ...analytics.workloadGroups, ...(analytics.serviceInvolvement?.groups ?? [])].find((g) => g.id === id);
    const point = analytics.timeSeries.points.find((p) => p.date === id);
    const journey = analytics.journeys.find((j) => j.id === id);
    const slice = group ?? point ?? journey;
    if (!slice) throw new RangeError("Unknown activity slice.");
    const ids = new Set(slice.drilldownIds);
    return analytics.rows.filter((r) => ids.has(r.id));
}
