import { SOURCE_ORIGINS, sessionOrigin } from "./cli-sources.mjs";

// The Microsoft 365 ids stay in the shared source vocabulary that saved reports and older views
// validate against. WIRE no longer retains or reads activity from them.
export function retainedSourceIds() {
    return ["github-copilot", "microsoft-365-chat", "microsoft-365-cowork"];
}

export function retainedSourceId(record) {
    return ["copilot-app", "copilot-app-chat"].includes(record?.sourceHost) ? "github-copilot" : null;
}

// The chat's history location, not the client used for an individual call.
export function chatOrigin(record) {
    if (retainedSourceId(record) !== "github-copilot") return null;
    const qualified = sessionOrigin(record.sourceSessionId);
    if (record.sourceOrigin === undefined) return qualified;
    if (qualified !== "app" && record.sourceOrigin !== qualified) return null;
    return SOURCE_ORIGINS.includes(record.sourceOrigin) ? record.sourceOrigin : null;
}

// The population keeps its established fields, so saved reports and the browser read the same
// shape. The Microsoft 365 members are always empty.
export function retainedSelection(records, rows, filters, projection, layer) {
    const dateBounded = Boolean(filters.from || filters.to);
    const selectedIds = new Set(rows.map(row => row.scenarioId));
    const scenarioIds = records.filter(record => typeof record.scenarioId === "string" && record.scenarioId
        && selectedIds.has(record.scenarioId)).map(record => record.scenarioId);
    const retainedIds = new Set(scenarioIds);
    const population = {
        scenarioIds,
        contextOnlyScenarioIds: [],
        contextDateBasis: dateBounded ? "ordinary-message-created" : null,
        nativeConversationKeys: [],
        rowIds: rows.map(row => row.id),
        rowScenarioIds: rows.map(row => row.scenarioId ?? null),
        rowUnits: rows.map(row => row.countUnit ?? (layer === "tool" ? "github-tool-call" : layer)),
        units: [...new Set(rows.map(row => row.countUnit ?? (layer === "tool" ? "github-tool-call" : layer)))],
        coverage: {
            unknownSourceScenarioIds: records.filter(record => retainedIds.has(record.scenarioId) && retainedSourceId(record) === null).map(record => record.scenarioId),
            nativeActivityDates: "unqualified",
            messageCreationDateScenarioIds: [], messageCreationDatesAvailable: false,
            nativeServices: "unqualified",
            nativeResponseLatency: "unsupported",
            nativeMessages: "representation-observations-not-unique-turns",
            nativeReports: "native-report-provenance-unqualified",
        },
    };
    return projection.narrowPopulation(population, population.scenarioIds, rows, records);
}