import { buildActivityAnalytics, buildActivitySelection, buildRequestActivity, projectPromptOrigins } from "./activity-analytics.mjs";
import { createActivityProjection } from "./activity-projection.mjs";
import { validateAnalyticsInput } from "./analytics-input.mjs";
import { OUTCOMES } from "./analytics.mjs";
import * as contract from "./assessment-contract.mjs";
import { assessmentBasis, assessmentOverview, assessmentRef, buildAssessmentModel } from "./assessment-read-model.mjs";
import { projectReportResults } from "./report-result-projection.mjs";
import { compareReportResultFacts, reportObservationHasError } from "./report-result-facts.mjs";
import { promptAuthorship } from "./prompt-authorship.mjs";
import { usageSummary, usageMembers, usageQuestionGroups, usageThresholds } from "./interaction-usage.mjs";
import { promptSizeMembers, promptSizeStats } from "./prompt-size.mjs";
import { comparePeriodCohorts } from "./period-comparison-math.mjs";
import { BoardError, mergeEvidenceWithState } from "./store.mjs";
import { serviceCategories } from "./service-categories.mjs";
import { time } from "./time.mjs";
import { searchWireContract } from "./search-wire-contract.mjs";
import { retainedSelection } from "./retained-population.mjs";
import { createHmac } from "node:crypto";
import { createCollectionStatus } from "./collection-status.mjs";

const historyNotes = createCollectionStatus();

const projection = createActivityProjection(time, serviceCategories, OUTCOMES);
const distinct = values => [...new Set(values)].sort();
const fields = (value, keys) => value && typeof value === "object" && !Array.isArray(value)
    && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));

export function validatePeriodSemanticSelection(value) {
    const receipt = value?.receipt;
    if (!fields(value, ["receipt", ...(value && Object.hasOwn(value, "withinScenarioIds") ? ["withinScenarioIds"] : [])])
        || value.withinScenarioIds !== undefined && (!Array.isArray(value.withinScenarioIds)
            || value.withinScenarioIds.some(id => typeof id !== "string" || !id) || new Set(value.withinScenarioIds).size !== value.withinScenarioIds.length)
        || !searchWireContract.analysisReceipt(receipt)) {
        throw new BoardError("A current v2 strict analysis receipt is required for these comparison periods. Reload search if its protocol changed.", 422);
    }
    return value;
}

export function validatePeriodComparisonInput(input) {
    const semantic = input?.semanticSelection !== undefined;
    if (!fields(input, ["schemaVersion", "expectedRevision", "options", "periods", semantic ? "semanticSelection" : "scenarioIds", "withinServices"])
        || input.schemaVersion !== 1 || !Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 0) {
        throw new BoardError("A period comparison requires its accepted stored revision and exact scope.", 422);
    }
    validateAnalyticsInput(input.options);
    if (input.options.timelineFrom !== undefined) throw new BoardError("Analyze timeline windows do not change comparison periods. Choose Period A and Period B.", 422);
    if (input.options.filters?.from !== undefined || input.options.filters?.to !== undefined) {
        throw new BoardError("Comparison dates belong to Period A and Period B, not the ordinary Analyze date filter.", 422);
    }
    if (semantic) validatePeriodSemanticSelection(input.semanticSelection);
    if ((!semantic && (!Array.isArray(input.scenarioIds) || input.scenarioIds.some(id => typeof id !== "string" || !id)
        || new Set(input.scenarioIds).size !== input.scenarioIds.length))
        || !Array.isArray(input.withinServices) || new Set(input.withinServices).size !== input.withinServices.length
        || input.withinServices.some(id => !serviceCategories.entries.some(service => service.id === id))) {
        throw new BoardError("Choose an exact retained interaction scope and supported service refinements.", 422);
    }
    if (!fields(input.periods, ["baseline", "later"])) throw new BoardError("Choose both comparison periods.", 422);
    for (const period of Object.values(input.periods)) {
        if (!fields(period, ["from", "to"])) throw new BoardError("Choose a start and end date for each period.", 422);
        try {
            time.calendar(period.from); time.calendar(period.to);
            time.range(period, time.normalize(input.options.timeContext).timeZone);
        } catch (error) {
            throw new BoardError(error.message, 422);
        }
    }
    return input;
}

export function selectPeriodApiParents(base, requestRows, selection, withinServices) {
    const semantic = selection.semanticMembership !== undefined;
    const selected = new Set(semantic ? selection.semanticMembership.scenarioIds : selection.scenarioIds);
    const parentScenarios = new Set(semantic
        ? [...selection.semanticMembership.scenarioIds, ...selection.semanticMembership.parentScenarioIds] : selection.scenarioIds);
    let parentCalls = base.apiCoverage.calls.filter(call => parentScenarios.has(call.scenarioId)
        && (selection.withinScenarioIds === undefined || selection.withinScenarioIds.includes(call.scenarioId)));
    if (withinServices.length) {
        const eligible = requestRows.filter(row => (semantic ? parentScenarios : selected).has(row.scenarioId)
            && withinServices.every(service => row.serviceAssociation.services.includes(service)));
        const parents = new Set(eligible.map(row => row.parentCallId));
        parentCalls = parentCalls.filter(call => parents.has(call.id));
    }
    return parentCalls;
}

// Canonical membership is established here, before any comparison arithmetic.
// This is a live read model, not a report snapshot or a disclosure approval.
export function buildPeriodComparison(state, input, { scenarios = mergeEvidenceWithState(state), model, semanticMembership } = {}) {
    validatePeriodComparisonInput(input);
    if (state.revision !== input.expectedRevision) throw new BoardError("The stored revision changed. Read the current Analyze view before comparing again.", 409);
    if (state.deletion?.pending) throw new BoardError("Local cleanup must finish before comparing retained periods.", 409);
    const records = new Map(scenarios.map(record => [record.scenarioId, record]));
    const semantic = input.semanticSelection !== undefined;
    if (semantic) {
        if (input.semanticSelection.withinScenarioIds?.some(id => !records.has(id))) {
            throw new BoardError("The comparison narrowing contains an interaction outside this retained revision.", 409);
        }
        if (!fields(semanticMembership, ["scenarioIds", "actionIds", "parentScenarioIds"])
            || Object.values(semanticMembership).some(ids => !Array.isArray(ids) || ids.some(id => typeof id !== "string" || !id) || new Set(ids).size !== ids.length)
            || [...semanticMembership.scenarioIds, ...semanticMembership.parentScenarioIds].some(id => !records.has(id))) {
            throw new BoardError("search-membership-unavailable", 409);
        }
        const all = new Set(buildActivitySelection(scenarios, { layer: input.options.layer, filters: { scope: "all", includeMetadata: true } }).rows.map(row => row.id));
        if (semanticMembership.actionIds.some(id => !all.has(id))) throw new BoardError("stale-search-membership", 409);
    } else if (input.scenarioIds.some(id => !records.has(id))) throw new BoardError("The selected interactions are no longer in this stored revision.", 409);
    model ??= buildAssessmentModel(state);
    if (contract.BASIS_KEYS.some(key => model.basis[key] !== assessmentBasis(state)[key])) {
        throw new BoardError("Comparison assessment facts no longer match the accepted stored revision.", 409);
    }
    const selected = new Set(semantic ? semanticMembership.scenarioIds : input.scenarioIds);
    const selectedActions = new Set(semantic ? semanticMembership.actionIds : []);
    const selection = semantic ? { semanticMembership,
        ...(input.semanticSelection.withinScenarioIds === undefined ? {} : { withinScenarioIds: input.semanticSelection.withinScenarioIds }) } : { scenarioIds: input.scenarioIds };
    const requestActivity = input.options.layer === "reported-api" && input.withinServices.length ? buildRequestActivity(scenarios) : null;
    const withinScenario = id => selection.withinScenarioIds === undefined || selection.withinScenarioIds.includes(id);
    const refine = rows => rows.filter(row => (selected.has(row.scenarioId) || selectedActions.has(row.id))
        && withinScenario(row.scenarioId)
        && input.withinServices.every(service => row.serviceAssociation.services.includes(service)));
    // Each period's note counts only the chats behind that period's own rows, so a caller's narrowed selection stays narrowed.
    const roster = state.importCoverage?.roster;
    const history = roster ? historyNotes.coverage(roster, roster, scenarios.map(record => record.sourceSessionId)) : null;
    const historyNote = rows => history?.summary.eligible ? historyNotes.viewGap(history.issues,
        rows.map(row => records.get(row.scenarioId)?.sourceSessionId), { pending: history.summary.pending }) : null;
    const buildSide = range => {
        const options = { ...input.options, filters: { ...input.options.filters, ...range } };
        const base = buildActivityAnalytics(scenarios, options);
        const rows = refine(base.rows), facetRows = refine(base.resultFacet.rows);
        let parentCalls = base.apiCoverage?.calls;
        if (base.layer === "reported-api") {
            parentCalls = selectPeriodApiParents(base, requestActivity?.["reported-api"], selection, input.withinServices);
        }
        const measuredParents = new Set(rows.map(row => row.scenarioId));
        const populationRecords = scenarios.filter(record => measuredParents.has(record.scenarioId)
            || !input.withinServices.length && selected.has(record.scenarioId) && withinScenario(record.scenarioId));
        const analytics = {
            ...base,
            ...projection.project(rows, { ...options, groupBy: base.groupBy, limit: options.limit ?? 10, bucket: base.timeSeries.bucket,
                timeContext: base.timeContext, dateRange: base.dateRange, timelineFrom: undefined, timelineLimit: 400, completeTimeline: true }, scenarios),
            population: retainedSelection(populationRecords, rows, { ...options.filters, ...base.dateRange }, projection, base.layer),
            resultFacet: { ...base.resultFacet, rows: facetRows, totals: projection.summarize(facetRows) },
            responseModels: base.layer === "tool" ? projection.responseModels(rows) : null,
            apiCoverage: base.layer === "reported-api" ? projection.apiCoverage(parentCalls, rows) : base.apiCoverage,
            httpCoverage: base.layer === "http" ? { observedResponseCount: rows.filter(row => row.observedGraphHttp).length,
                noResponseRecordCount: rows.filter(row => !row.observedGraphHttp).length } : base.httpCoverage,
            revision: state.revision,
        };
        const scenarioIds = distinct(rows.map(row => row.scenarioId));
        const associations = scenarioIds.map(id => model.catalog.find(item => item.scenarioId === id));
        const interactionRefs = distinct(associations.filter(item => item?.status === "retained" && item.interactionRef).map(item => item.interactionRef));
        const unmappedScenarioIds = scenarioIds.filter((id, index) => !associations[index]?.interactionRef || associations[index].status !== "retained");
        const assessment = assessmentOverview(state, model, interactionRefs);
        const origins = projectPromptOrigins(scenarioIds.map(id => records.get(id)));
        const members = usageMembers(origins), usage = usageSummary(members.map(m => m.usage));
        const sizes = promptSizeMembers(origins);
        const questions = {};
        for (const [question,threshold] of [["author"], ["model"], ...usageThresholds.map(n => ["tool",n])]) {
            const {groups, selected, unranked} = usageQuestionGroups(members, question, threshold);
            questions[threshold ? `tool-${threshold}` : question] = { eligible:selected.length, unranked,
                groups:groups.map(({label,summary:{metered,eligible,total,cacheReadShare},context}) =>
                    ({label,metered,eligible,total,cacheReadShare,...(context ? {context} : {})})) };
        }
        return {
            usage: { ...usage, questions },
            promptSizes: Object.fromEntries(promptAuthorship.actors.map(actor =>
                [actor, promptSizeStats(sizes.filter(m => m.actor === actor).map(m => m.size))])),
            range: { ...range }, dateRange: base.dateRange, analytics, rowIds: rows.map(row => row.id), scenarioIds, historyNote: historyNote(rows),
            interactionRefs, unmappedScenarioIds, assessment,
            reviewStatusRevisions: associations.filter(item => item?.interactionRef).map(item => ({
                scenarioId: item.scenarioId, interactionRef: item.interactionRef, revision: item.reviewStatusRevision ?? null,
            })),
            interactionCoverage: assessment.metrics.map(metric => ({
                metricRef: metric.metricRef, slot: contract.metricSlotKey(metric),
                eligibleUnitRefs: [...metric.eligibleUnitRefs], coveredUnitRefs: [...metric.coveredUnitRefs],
            })),
        };
    };
    const baseline = buildSide(input.periods.baseline), later = buildSide(input.periods.later);
    const resultRef = (kind, value) => `${kind}-${createHmac("sha256", state.pseudonymKey).update(`${kind}:${value}`).digest("hex").slice(0, 16)}`;
    for (const side of [baseline, later]) {
        side.resultMembership = (input.options.layer ?? "tool") === "tool"
            ? side.analytics.rows.map(row => ({ rowRef: resultRef("row", row.id), memberRef: assessmentRef(state, "record", row.id) })) : [];
        side.resultFacts = (input.options.layer ?? "tool") === "tool" ? projectReportResults(scenarios, state.pseudonymKey, {
            memberRefs: side.resultMembership.map(member => member.memberRef),
        }).facts : null;
        if (side.resultFacts) {
            const issueRefs = new Set(side.resultFacts.calls.filter(call =>
                call.completion === "failed" || call.observations.some(reportObservationHasError)).map(call => call.ref));
            const interactions = new Set(), affected = new Set(), issueRowIds = [];
            for (const row of side.analytics.rows) {
                const origin = promptAuthorship.interactionIdentity(records.get(row.scenarioId));
                interactions.add(origin);
                if (!issueRefs.has(assessmentRef(state, "record", row.id))) continue;
                affected.add(origin);
                issueRowIds.push(row.id);
            }
            side.changeSummary = { interactions: interactions.size, affected: affected.size, issueRowIds };
        }
    }
    return {
        kind: "retained-period-comparison", schemaVersion: 1, revision: state.revision,
        assessmentBasis: { ...model.basis }, source: structuredClone(model.source), timeContext: baseline.analytics.timeContext,
        options: structuredClone(input.options),
        selection: { ...structuredClone(selection), withinServices: [...input.withinServices] },
        definitions: { activitySchemaVersion: baseline.analytics.schemaVersion, layer: baseline.analytics.layer, unit: baseline.analytics.unit,
            serviceInvolvement: structuredClone(serviceCategories.involvementDefinition), metricProjectionVersion: contract.METRIC_PROJECTION_VERSION,
            resultProjectionVersion: 1 },
        scope: {
            membership: "Matching canonical records across all pages, selected by each record's retained start time.",
            findings: "Full retained interactions selected by matching records; their recorded timings can include calls outside the period or filters.",
            dates: "Both local calendar dates included. Undated records cannot be placed in either period. Retained history gaps remain gaps.",
            interpretation: "Observed differences only. Unequal periods, shared records, different activity and timing coverage do not establish causal improvement.",
        },
        periods: { baseline, later },
        comparison: comparePeriodCohorts(baseline, later),
        resultComparison: (input.options.layer ?? "tool") === "tool" ? compareReportResultFacts(baseline.resultFacts, later.resultFacts)
            : { version: 1, status: "unavailable", reason: "not-tool-call-cohort", groups: [] },
    };
}
