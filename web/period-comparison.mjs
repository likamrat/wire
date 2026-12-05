// Serialized with the shell. Private text is used only to select the accepted roster.
export function createPeriodComparisonState({ time, search, contract, projection, categories, comparePeriodCohorts, validateNativePeriods, searchContract, resultContract, typedText = prompt => prompt?.text }) {
    if (typeof comparePeriodCohorts !== "function") throw new TypeError("The shared comparison derivation is required.");
    let generation = 0, pending = null, accepted = null;
    const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    const sameIds = (a, b) => Array.isArray(a) && Array.isArray(b) && same([...a].sort(), [...b].sort());
    const orderedRows = rows => [...rows].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
    const require = condition => { if (!condition) throw new Error("Comparison facts do not match the accepted revision, definitions or exact membership. Read the current Analyze view."); };
    function semanticScope(value, revision) {
        const receipt = value?.receipt;
        require(value?.status === "ready" && value.coverage === "whole-retained-corpus"
            && searchContract?.analysisReceipt(receipt) && receipt.revision === revision
            && ["scenarioIds", "actionIds", "parentScenarioIds"].every(key => Array.isArray(value[key])
                && value[key].every(id => typeof id === "string" && id.length) && new Set(value[key]).size === value[key].length));
        return { scenarioIds: [...value.scenarioIds], actionIds: [...value.actionIds], parentScenarioIds: [...value.parentScenarioIds] };
    }
    function validateNarrowing(ids, scenarios) {
        require(ids === undefined || Array.isArray(ids) && new Set(ids).size === ids.length
            && ids.every(id => typeof id === "string" && scenarios.some(record => record.scenarioId === id)));
    }
    function prepare(snapshot, options, periods, query = "", withinServices = [], semanticSearch, nativeView = snapshot?.nativeRead) {
        if (!Array.isArray(snapshot?.scenarios)) throw new Error("The complete retained interaction roster is unavailable.");
        const sources = new Map((snapshot.sessions ?? []).map(source => [source.sessionId, source]));
        if (semanticSearch !== undefined) {
            semanticScope(semanticSearch, snapshot.revision);
            validateNarrowing(semanticSearch.withinScenarioIds, snapshot.scenarios);
            require(!query.trim() || semanticSearch.withinScenarioIds !== undefined);
        }
        const scenarioIds = semanticSearch === undefined ? snapshot.scenarios.filter(record => {
            const source = sources.get(record.sourceSessionId);
            return !query.trim() || search.phrase(query, [typedText(record.userPrompt), record.title, source?.project, source?.name,
                record.project, record.sourceSessionName, record.sourceSessionId]);
        }).map(record => record.scenarioId).sort() : null;
        for (const range of Object.values(periods)) {
            time.calendar(range.from); time.calendar(range.to); time.range(range, options.timeContext.timeZone);
        }
        const { from, to, ...filters } = options.filters;
        const includeNative = snapshot.nativeRead?.status === "bounded"
            && (!filters.sources?.length || filters.sources.some(source => source.startsWith("microsoft-")));
        const refined = includeNative && Boolean(nativeView?.textSelection || nativeView?.groupId);
        if (includeNative && (!nativeView || query.trim() || semanticSearch !== undefined && !refined)) {
            throw new Error("Read the complete Microsoft Search view and clear any additional local text refinement before comparing periods.");
        }
        if (includeNative && (snapshot.nativeGroupBinding || snapshot.nativeRead.groupId) && !nativeView?.groupId) {
            throw new Error("The original Microsoft group receipt is unavailable. Read its current view.");
        }
        const nativeViewId = refined ? nativeView.viewId : nativeView?.allViewId;
        if (includeNative && !/^[a-f0-9]{64}$/.test(nativeViewId ?? "")) {
            throw new Error("Read the complete Microsoft source view before comparing periods.");
        }
        return { schemaVersion: 1, expectedRevision: snapshot.revision, options: { ...options, filters },
            ...(includeNative ? { nativeViewId, ...(refined ? { nativeViewKind: "current" } : {}) } : {}),
            periods: structuredClone(periods), ...(semanticSearch === undefined ? { scenarioIds } : { semanticSelection: {
                receipt: structuredClone(semanticSearch.receipt),
                ...(semanticSearch.withinScenarioIds === undefined ? {} : { withinScenarioIds: [...semanticSearch.withinScenarioIds] }),
            } }), withinServices: [...withinServices] };
    }
    function begin(input, snapshot, semanticSearch, hasSearch = false) {
        accepted = null;
        require(Array.isArray(snapshot.assessment?.catalog) && typeof hasSearch === "boolean");
        const filters = input.options.filters;
        pending = { token: ++generation, input: structuredClone(input),
            basis: structuredClone(snapshot.assessment.basis), source: structuredClone(snapshot.assessment.source),
            catalog: structuredClone(snapshot.assessment.catalog), unit: snapshot.analytics.unit,
            scenarios: structuredClone(snapshot.scenarios),
            scope: {
                hasSearch: hasSearch || input.semanticSelection !== undefined,
                projects: (filters.projectIds ?? []).filter(id => id !== null).map(id => ({
                    id, name: snapshot.scenarios.find(record => record.projectId === id)?.project || null,
                })),
                sessions: (filters.sourceSessionIds ?? []).map(id => ({
                    id, name: snapshot.sessions?.find(source => source.sessionId === id)?.name
                        || snapshot.scenarios.find(record => record.sourceSessionId === id)?.sourceSessionName || null,
                })),
            },
            semanticMembership: input.semanticSelection ? semanticScope(semanticSearch, snapshot.revision) : null };
        if (input.semanticSelection) {
            validateNarrowing(input.semanticSelection.withinScenarioIds, snapshot.scenarios);
            require(searchContract.sameReceipt(input.semanticSelection.receipt, semanticSearch.receipt)
                && same(input.semanticSelection.withinScenarioIds, semanticSearch.withinScenarioIds));
        }
        return generation;
    }
    function accept(token, value) {
        if (pending?.token !== token) return false;
        accepted = null;
        const { input, basis, source, catalog, unit, scenarios, semanticMembership } = pending;
        const datedLegacyUnit = ({
            "source-qualified tool calls": "Work IQ tool calls",
            "source-qualified returned-result observations": "reported API result units",
        })[unit];
        const supportedUnits = {
            tool: ["Work IQ tool calls", "source-qualified tool calls"],
            "reported-api": ["reported API result units", "source-qualified returned-result observations"],
            http: ["direct HTTP records"], "direct-request": ["recorded Graph request sites"],
            "recorded-http": ["recorded Graph request sites"], "code-reference": ["Graph code references"],
        };
        const nativeDatesExcluded = typeof datedLegacyUnit === "string" && datedLegacyUnit === value?.definitions?.unit
            && ["baseline", "later"].every(side => value.periods?.[side]?.analytics?.measurementEligibility?.nativeActivityDates === "unqualified"
                && Array.isArray(value.periods[side].analytics.rows)
                && value.periods[side].analytics.rows.every(row => !row.countUnit?.startsWith("native-")));
        require(value?.kind === "retained-period-comparison" && value.schemaVersion === 1 && value.revision === input.expectedRevision
            && same(value.assessmentBasis, basis) && same(value.source, source)
            && same(value.timeContext, time.normalize(input.options.timeContext))
            && same(value.options, input.options) && same(value.selection, { ...(semanticMembership ? { semanticMembership,
                ...(input.semanticSelection.withinScenarioIds === undefined ? {} : { withinScenarioIds: input.semanticSelection.withinScenarioIds }) }
                : { scenarioIds: input.scenarioIds }), withinServices: input.withinServices })
            && value.definitions?.activitySchemaVersion === 2 && value.definitions.layer === (input.options.layer ?? "tool")
            && supportedUnits[value.definitions.layer]?.includes(value.definitions.unit)
            && (value.definitions.unit === unit || nativeDatesExcluded)
            && value.definitions.metricProjectionVersion === contract.METRIC_PROJECTION_VERSION
            && same(value.definitions.serviceInvolvement, categories.involvementDefinition));
        contract.validateBasis(value.assessmentBasis);
        for (const key of ["baseline", "later"]) {
            const side = value.periods?.[key], analytics = side?.analytics;
            require(side && analytics && same(side.range, input.periods[key])
                && same(side.dateRange, time.range(side.range, value.timeContext.timeZone))
                && same(side.dateRange, analytics.dateRange)
                && same(analytics.timeContext, value.timeContext) && analytics.revision === value.revision
                && analytics.schemaVersion === value.definitions.activitySchemaVersion
                && analytics.groupBy === (input.options.groupBy ?? "workload")
                && analytics.layer === value.definitions.layer && analytics.unit === value.definitions.unit
                && Array.isArray(analytics.rows)
                && sameIds(side.interactionRefs, side.assessment?.interactionRefs)
                && new Set(side.interactionRefs).size === side.interactionRefs.length
                && Array.isArray(side.interactionCoverage));
            const filters = { ...input.options.filters, ...side.dateRange };
            const validRows = (rows, scope) => Array.isArray(rows) && new Set(rows.map(row => row?.id)).size === rows.length
                && rows.every(row => row && typeof row.id === "string" && row.id.length > 0
                    && typeof row.scenarioId === "string" && (semanticMembership
                        ? semanticMembership.scenarioIds.includes(row.scenarioId) || semanticMembership.actionIds.includes(row.id)
                        : input.scenarioIds.includes(row.scenarioId))
                    && (input.semanticSelection?.withinScenarioIds === undefined || input.semanticSelection.withinScenarioIds.includes(row.scenarioId))
                    && (row.sourceSessionId === null || typeof row.sourceSessionId === "string")
                    && (row.projectId === null || typeof row.projectId === "string")
                    && typeof row.tool === "string" && row.tool.length > 0 && typeof row.scope === "string" && row.scope.length > 0
                    && typeof row.workload === "string" && ["user", "agent", "unknown"].includes(row.promptAuthor)
                    && typeof row.endpoint?.id === "string" && typeof row.endpoint.label === "string"
                    && Array.isArray(row.serviceAssociation?.services) && row.serviceAssociation.services.every(service => typeof service === "string")
                    && Array.isArray(row.serviceAssociation.gaps)
                    && (row.durationMs === null || Number.isFinite(row.durationMs) && row.durationMs >= 0)
                    && typeof row.startedAt === "string" && Number.isFinite(Date.parse(row.startedAt))
                    && projection.selected(row, scope)
                    && input.withinServices.every(service => row.serviceAssociation.services.includes(service)));
            const facet = analytics.resultFacet;
            require(validRows(analytics.rows, filters) && sameIds(side.rowIds, analytics.rows.map(row => row.id))
                && new Set(side.rowIds).size === side.rowIds.length
                && sameIds(side.scenarioIds, [...new Set(analytics.rows.map(row => row.scenarioId))])
                && facet?.scope === "before-outcome"
                && validRows(facet.rows, { ...filters, outcomes: undefined })
                && same(facet.totals, projection.summarize(facet.rows))
                && same(orderedRows(analytics.rows), orderedRows(facet.rows.filter(row => projection.selected(row, filters)))));
            const projected = projection.project(analytics.rows, {
                groupBy: input.options.groupBy ?? "workload", limit: input.options.limit ?? 10, bucket: input.options.bucket ?? "day",
                filters: { ...input.options.filters, ...side.range }, timeContext: value.timeContext, dateRange: side.dateRange,
                timelineLimit: 400, completeTimeline: true,
            }, scenarios);
            require(Object.entries(projected).every(([field, expected]) => same(analytics[field], expected)));
            if (semanticMembership && analytics.apiCoverage) {
                const parents = new Set([...semanticMembership.scenarioIds, ...semanticMembership.parentScenarioIds]);
                require(Array.isArray(analytics.apiCoverage.calls) && analytics.apiCoverage.calls.every(call => parents.has(call.scenarioId)
                    && (input.semanticSelection.withinScenarioIds === undefined || input.semanticSelection.withinScenarioIds.includes(call.scenarioId)))
                    && same(analytics.apiCoverage, projection.apiCoverage(analytics.apiCoverage.calls, analytics.rows)));
            }
            const associations = side.scenarioIds.map(id => catalog.find(item => item.scenarioId === id));
            const refs = [...new Set(associations.filter(item => item?.status === "retained" && item.interactionRef).map(item => item.interactionRef))];
            require(sameIds(side.interactionRefs, refs) && sameIds(side.unmappedScenarioIds, side.scenarioIds.filter((id, index) =>
                !associations[index]?.interactionRef || associations[index].status !== "retained"))
                && same(side.reviewStatusRevisions, associations.filter(item => item?.interactionRef).map(item => ({
                    scenarioId: item.scenarioId, interactionRef: item.interactionRef, revision: item.reviewStatusRevision ?? null,
                }))));
            side.assessment.metrics.forEach(contract.validateMetric);
            const coverage = side.assessment.metrics.map(metric => ({
                metricRef: metric.metricRef, slot: contract.metricSlotKey(metric),
                eligibleUnitRefs: metric.eligibleUnitRefs, coveredUnitRefs: metric.coveredUnitRefs,
            }));
            require(same(coverage, side.interactionCoverage) && new Set(coverage.map(item => item.slot)).size === coverage.length
                && side.assessment.metrics.every(metric => same(metric.basis, basis)));
            contract.validateAssessmentAttempts(side.assessment.assessmentAttempts);
            require(side.assessment.assessmentAttempts.every(item => side.interactionRefs.includes(item.interactionRef))
                && sameIds(side.assessment.reviewStatuses.map(item => item.interactionRef),
                    [...new Set(side.reviewStatusRevisions.filter(item => item.revision !== null).map(item => item.interactionRef))]));
            for (const item of side.assessment.reviewStatuses) {
                require(side.interactionRefs.includes(item.interactionRef));
                contract.validateReviewStatus(item.reviewStatus);
            }
        }
        require(same(value.comparison, comparePeriodCohorts(value.periods.baseline, value.periods.later)));
        require(value.nativeViewId === input.nativeViewId);
        require(value.nativeViewKind === input.nativeViewKind);
        if (input.nativeViewId !== undefined) {
            require(typeof validateNativePeriods === "function");
            validateNativePeriods(value.nativePeriods, { baseline: value.periods.baseline.dateRange, later: value.periods.later.dateRange });
            require(input.nativeViewKind === "current" ? value.nativePeriods.schemaVersion === 2 : value.nativePeriods.schemaVersion === 1);
        } else require(value.nativePeriods === undefined);
        if (value.definitions.resultProjectionVersion !== undefined) {
            require(value.definitions.resultProjectionVersion === 1 && typeof resultContract?.compareReportResultFacts === "function");
            if (value.definitions.layer === "tool") {
                for (const side of Object.values(value.periods)) {
                    require(Array.isArray(side.resultMembership));
                    resultContract.validateReportResultFacts(side.resultFacts, { memberRefs: side.resultMembership.map(item => item.memberRef) });
                    const nativeRows = (value.nativePeriods?.rows ?? []).filter(row => row.unit === "native-tool-call"
                        && row.startedAt !== null && row.startedAt >= side.dateRange.from && row.startedAt < side.dateRange.to);
                    require(side.resultFacts.calls.length === side.analytics.rows.length + nativeRows.length
                        && new Set(side.resultMembership.map(item => item.rowRef)).size === side.resultMembership.length);
                    if (side.changeSummary !== undefined) {
                        const { interactions, affected, issueRowIds } = side.changeSummary;
                        const ids = new Set(side.rowIds);
                        require(!value.nativePeriods && Number.isSafeInteger(interactions) && interactions >= 0
                            && interactions <= side.scenarioIds.length && Boolean(interactions) === Boolean(ids.size)
                            && Number.isSafeInteger(affected) && affected >= 0 && affected <= interactions
                            && Array.isArray(issueRowIds) && new Set(issueRowIds).size === issueRowIds.length
                            && issueRowIds.every(id => ids.has(id)) && affected <= issueRowIds.length
                            && Boolean(affected) === Boolean(issueRowIds.length)
                            && issueRowIds.length === side.resultFacts.calls.filter(call =>
                                call.completion === "failed" || call.observations.some(resultContract.reportObservationHasError)).length);
                    }
                }
                require(same(value.resultComparison, resultContract.compareReportResultFacts(value.periods.baseline.resultFacts, value.periods.later.resultFacts)));
            } else require(value.periods.baseline.resultFacts === null && value.periods.later.resultFacts === null
                && same(value.resultComparison, { version: 1, status: "unavailable", reason: "not-tool-call-cohort", groups: [] }));
        }
        pending.scope.endpoints = (input.options.filters.endpoints ?? []).map(id => {
            const names = ["baseline", "later"].map(side => value.periods[side].analytics.filterOptions?.endpoints?.find(entry => entry.id === id)?.label ?? null);
            require(names[0] === names[1]);
            return { id, name: names[0] };
        });
        accepted = structuredClone(value);
        return true;
    }
    function leave() { generation++; pending = null; accepted = null; }
    function observe(status) {
        if (!status?.basis || !pending) return false;
        if (same(status.basis, pending.basis) && !(status.pendingCleanup && status.kind !== "artifact-deletion")) return false;
        leave(); return true;
    }
    return { prepare, begin, accept, leave, observe, consumer: () => accepted ? structuredClone(accepted) : null,
        scope: () => accepted ? structuredClone(pending.scope) : null };
}

export function createPeriodComparisonPresentation(time) {
    const choices = { "previous-week": "Previous week", "this-week": "This week",
        "previous-month": "Previous month", "this-month": "This month", custom: "Custom dates" };
    function preset(name, context, now) {
        if (name === "custom") return null;
        if (!Object.hasOwn(choices, name)) throw new RangeError("Unknown comparison date preset.");
        const bucket = name.endsWith("week") ? "week" : "month";
        const current = time.preset(bucket, context.timeZone, now);
        if (name.startsWith("this-")) return current;
        const to = time.addDays(current.from, -1);
        return { from: bucket === "week" ? time.addDays(to, -6) : time.calendar(to.slice(0, 7) + "-01"), to };
    }
    function names(ranges, context, now) {
        const showYear = new Set(ranges.flatMap(range => [range.from.slice(0, 4), range.to.slice(0, 4)])).size > 1;
        const resolved = Object.keys(choices).filter(key => key !== "custom").map(key => [key, preset(key, context, now)]);
        return ranges.map(range => {
            const match = resolved.find(([, value]) => value.from === range.from && value.to === range.to);
            if (match) {
                const key = match[0], label = choices[key];
                return { label, phrase: (key.startsWith("previous") ? "the " : "") + label.toLowerCase(), preset: key };
            }
            const label = time.formatDate(range.from, context, showYear)
                + (range.from === range.to ? "" : " – " + time.formatDate(range.to, context, showYear));
            return { label, phrase: "during " + label, preset: "custom" };
        });
    }
    function rates(baseline, later, outcome = "failure") {
        const values = [baseline, later].map(side => side.count ? side[outcome] * 100 / side.count : null);
        let digits = 2;
        while (digits < 15 && (values.some(value => value !== null && value !== 0 && Number(value.toFixed(digits)) === 0)
            || values.every(value => value !== null) && values[0] !== values[1] && values[0].toFixed(digits) === values[1].toFixed(digits))) digits++;
        return values.map(value => value === null ? null : value.toFixed(digits) + "%");
    }
    function completeDays(days, context, now = new Date().toISOString()) {
        if (![7, 14, 30].includes(Number(days))) throw new RangeError("Choose 7, 14 or 30 complete days.");
        const to = time.addDays(time.day(now, context.timeZone), -1);
        const from = time.addDays(to, 1 - Number(days)), earlierEnd = time.addDays(from, -1);
        return { aFrom: time.addDays(earlierEnd, 1 - Number(days)), aTo: earlierEnd, bFrom: from, bTo: to };
    }
    return { choices, preset, names, rates, completeDays };
}

export function mountPeriodComparison({ root, setup = root, toggle, api, time, search, categories, results, projection, createState, chartDownload, modelNameNode = id => id,
    assessmentFactories, getContext, navigate, open, useAnalyze, ux, onSearch, recordLink, syncFilters, createReport, openSearch, onAccepted, onPairChange, hiddenInteraction = () => false, typedText }) {
    const doc = root.ownerDocument;
    const presentation = assessmentFactories.periodComparison.createPresentation(time);
    let machine, metricSlotKey, contractPromise, contextKey = "", requestKey = "", generation = 0, lastRoute = "", shown = false, blockedSnapshot = null, outcomeObserver = null;
    let selectedPeriod = "baseline", rosterKey = "", resultObservationHasError;
    let usageChoice = {question:"all",threshold:30000};
    let completionIntent = null, entryIntent = null;
    let accessWithdrawn = false, acceptedPublication = null, outcomeLayer = "tool";
    const publicationToken = () => typeof api.publicationToken === "function" ? api.publicationToken() : null;
    const publicationCurrent = token => !accessWithdrawn && token != null
        && typeof api.isCurrent === "function" && api.isCurrent(token) === true;
    const readCurrent = (started, token) => {
        if (started !== generation) return false;
        if (publicationCurrent(token)) return true;
        withdrawAccess(); return false;
    };
    const snapshotKey = context => JSON.stringify([context.snapshot?.revision, context.snapshot?.nativeRead?.revision, context.snapshot?.assessment?.basis, context.snapshot?.assessment?.source]);
    const number = value => new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 }).format(value);
    const el = (tag, text, cls) => {
        const node = doc.createElement(tag);
        if (text !== undefined) node.textContent = text;
        if (cls) node.className = cls;
        return node;
    };
    const button = (label, action) => {
        const node = el("button", label, "quiet"); node.type = "button"; node.addEventListener("click", action); return node;
    };
    const title = el("h2", "Compare", "visually-hidden");
    title.id = "periodComparisonTitle"; title.tabIndex = -1;
    function stop() { navigate({ compare: undefined }); toggle.focus(); }
    const form = el("form", undefined, "period-comparison-controls");
    const calendar = el("section", undefined, "comparison-calendar report-options-popover");
    calendar.id = "comparisonCustomDates";
    let calendarSide = null;
    calendar.append(form);
    const calendars = {};
    const periodRoles = { a: "Baseline", b: "Selected" };
    const readingRoles = [
        {label: periodRoles.a, phrase: "in the baseline period"},
        {label: periodRoles.b, phrase: "in the selected period"},
    ];
    for (const [side, label] of [["a", "Period A"], ["b", "Period B"]]) {
        const group = el("fieldset"); group.append(el("legend", periodRoles[side]));
        form.append(group);
        calendars[side] = assessmentFactories.createDateRangeCalendar({ root: group, id: "comparison" + side.toUpperCase(),
            label, time, ux, context: () => getContext().options.timeContext, current: () => publicationCurrent(publicationToken()),
            onChange: () => { if (calendars.a && calendars.b) apply.disabled = !calendars.a.valid() || !calendars.b.valid(); } });
    }
    const apply = el("button", "Apply dates", "primary"); apply.type = "submit"; apply.id = "applyPeriodComparison";
    const calendarActions = el("div", undefined, "report-popover-actions");
    const cancelCalendar = button("Cancel", () => calendarChoices.close());
    calendarActions.append(cancelCalendar, apply); form.append(calendarActions); setup.append(calendar);
    const datesButton = el("button");
    datesButton.id = "comparisonDates";
    function activePreset() {
        const { route, options } = getContext();
        return ["7", "14", "30"].find(days => Object.entries(presentation.completeDays(Number(days), options.timeContext))
            .every(([key, value]) => route[key] === value)) ?? "custom";
    }
    const calendarChoices = ux.datesPicker({ panel: calendar, editor: form, trigger: datesButton, optionKey: "comparisonRange",
        current: () => shown && publicationCurrent(publicationToken()), selected: activePreset,
        onPreset: days => navigate({ ...presentation.completeDays(Number(days), getContext().options.timeContext), compare: "periods" }),
        onCustom(origin) {
            const ranges = periods(getContext().route);
            calendarSide = origin.dataset.editPeriod ?? null;
            for (const [id,group] of [["a",form.firstElementChild],["b",form.children[1]]]) group.hidden = Boolean(calendarSide && calendarSide !== id);
            calendar.dataset.single = String(Boolean(calendarSide));
            calendars.a.reset(ranges.baseline); calendars.b.reset(ranges.later);
        },
        onClose() { delete calendar.dataset.single; for (const editor of Object.values(calendars)) editor.clear(); } });
    const dateHint = el("p", undefined, "visually-hidden"); dateHint.id = "comparisonDateHint";
    const scopeRow = el("div", undefined, "period-comparison-scope");
    const scope = el("p", undefined, "visually-hidden");
    const searchLabel = el("label", "Search these interactions", "search-label"), searchInput = el("input");
    searchInput.type = "search"; searchInput.autocomplete = "off"; searchInput.id = "comparisonSearch";
    searchLabel.append(searchInput);
    searchLabel.hidden = typeof openSearch === "function";
    searchInput.addEventListener("input", () => {
        if (!publicationCurrent(publicationToken())) { searchInput.value = ""; searchInput.defaultValue = ""; return; }
        onSearch(searchInput.value);
    });
    searchInput.addEventListener("keydown", event => {
        if (!publicationCurrent(publicationToken())) return;
        if (event.key === "Escape" && searchInput.value) { searchInput.value = ""; onSearch(""); event.preventDefault(); }
    });
    const status = el("p", undefined, "context-help-note"); status.id = "periodComparisonStatus"; status.setAttribute("role", "status");
    status.hidden = true;
    function setStatus(message, className = "context-help-note") {
        status.textContent = message; status.className = className; status.hidden = !message;
        if (status.classList.contains("comparison-progress")) output.append(status);
        else setup.insertBefore(status, scopeRow);
    }
    const output = el("div"); output.id = "periodComparisonResults"; output.tabIndex = -1;
    const report = button("Create report", () => {
        const publication = acceptedPublication;
        const value = consumer();
        if (!value) return;
        const context = getContext();
        const selection = context.semanticSearch ? { receipt: structuredClone(context.semanticSearch.receipt),
            ...(value.selection.withinScenarioIds === undefined ? {} : { withinScenarioIds: [...value.selection.withinScenarioIds] }),
        } : undefined;
        if (publicationCurrent(publication)) createReport?.(value, selection, usageChoice);
    });
    report.id = "createPeriodReport"; report.disabled = true; report.hidden = true;
    const resultHeading = el("div", undefined, "period-comparison-heading");
    const resultTitle = el("h2", "Comparison results"); resultTitle.id = "periodComparisonResultsTitle"; resultTitle.tabIndex = -1;
    const optionsSlot = el("div"); optionsSlot.id = "comparisonOptionsSlot";
    resultHeading.append(resultTitle); resultHeading.hidden = true;
    const chartControls = el("div", undefined, "comparison-chart-controls workspace-command-row"), quick = el("select");
    const commandTools = el("div",undefined,"workspace-command-tools");
    quick.id = "comparisonQuickChoice"; quick.setAttribute("aria-label", "Comparison starting point");
    for (const [value, label] of [["all", "All activity"], ["errors", "Errors & failures"], ["completed", "Completed calls"],
        ["mine", "Human prompts"], ["agent", "Agent prompts"], ["custom", "Custom activity"]]) {
        const option = el("option", label); option.value = value; option.hidden = value === "custom"; quick.append(option);
    }
    quick.addEventListener("change", () => {
        if (!publicationCurrent(publicationToken())) return;
        const value = quick.value;
        navigate(value === "mine" || value === "agent" ? { authors: value === "mine" ? "user" : "agent" }
            : { comparisonFocus: ["errors", "completed"].includes(value) ? value : undefined, authors: undefined, result: undefined });
    });
    const views = el("div", undefined, "comparison-chart-views");
    views.setAttribute("role", "group"); views.setAttribute("aria-label", "Comparison chart");
    for (const [key, name] of [["outcomes", "Outcomes"], ["timeline", "Timeline"], ["tools", "By tool"], ["timing", "Timing"]]) {
        const control = button(name, () => { if (consumer()) navigate({ comparisonView: key }); });
        control.dataset.comparisonView = key; views.append(control);
    }
    commandTools.append(datesButton, quick, optionsSlot); chartControls.append(commandTools);
    const additionalOptions = el("fieldset", undefined, "comparison-options");
    additionalOptions.append(el("legend", "Comparison"));
    function optionControl(id, label, entries, change, multiple = false) {
        const field = el("label"), control = el("select");
        control.id = id; control.setAttribute("aria-label", label); control.multiple = multiple;
        if (multiple) { control.dataset.selectMode = "multiple"; control.dataset.selectCommit = "immediate"; control.dataset.allLabel = "All"; }
        if (multiple && entries.some(([value]) => value === "")) control.dataset.emptyValue = "";
        for (const [value, text] of entries) { const choice = el("option", text); choice.value = value; control.append(choice); }
        control.addEventListener("change", () => { if (publicationCurrent(publicationToken())) change(control); });
        field.append(el("span", label), control); additionalOptions.append(field); return control;
    }
    const bucketControl = optionControl("comparisonBucket", "Timeline interval", [["day", "Day"], ["week", "Week"], ["month", "Month"]],
        control => navigate({ bucket: control.value }));
    const groupingControl = optionControl("comparisonGrouping", "Breakdown grouping", [["tool", "Tool"], ["workload", "Activity category"], ["endpoint", "Path or operation"]],
        control => navigate({ chart: control.value }));
    const serviceControl = optionControl("comparisonServices", "Any selected service", [["", "All services"], ...categories.entries.map(({ id }) => [id, id])],
        control => navigate({ services: [...control.selectedOptions].map(option => option.value).filter(Boolean).join(",") || undefined }), true);
    const withinControl = optionControl("comparisonWithinServices", "Within every selected service", [["", "No intersection"], ...categories.entries.map(({ id }) => [id, id])],
        control => navigate({ withinServices: [...control.selectedOptions].map(option => option.value).filter(Boolean).join(",") || undefined }), true);
    const missingControl = optionControl("comparisonMissingService", "Missing service details", [["true", "Include"], ["false", "Exclude"]],
        control => navigate({ includeMissingService: control.value === "true" }));
    const endpointControl = optionControl("comparisonEndpoint", "Path or operation", [["", "All paths and operations"]],
        control => navigate({ endpoint: control.value || undefined }));
    additionalOptions.append(button("Use Analyze view", () => { if (publicationCurrent(publicationToken())) useAnalyze(); }));
    doc.getElementById("analyzeFilterPanel").append(additionalOptions);
    const footer = el("div", undefined, "comparison-actions"); footer.id = "comparisonActions";
    const inspect = el("section", undefined, "compare-inspection"); inspect.hidden = true;
    const inspectTitle = el("h2"); inspectTitle.tabIndex = -1;
    const inspectBody = el("div"), inspectClose = button("Back to comparison", () => closeInspection(true));
    inspect.append(inspectClose, inspectTitle, inspectBody);
    let inspected = null, inspectionReturn = null, inspectionTrigger = null, paintedView = "";
    function closeInspection(restore = false) {
        inspect.hidden = true; inspected = null;
        if (restore && publicationCurrent(acceptedPublication) && inspectionTrigger?.checkVisibility()) inspectionTrigger.focus({ preventScroll: true });
    }
    inspect.addEventListener("keydown", event => { if (event.key === "Escape") { event.preventDefault(); closeInspection(true); } });
    const calls = button("View calls", () => {
        const value = consumer();
        if (selectedCallCount(value) !== null) selectedPeriod = value.periods.later.rowIds.length ? "later" : "baseline";
        openInspection("calls", calls);
    });
    const callLabel = calls.firstChild;
    calls.id = "viewComparisonCalls";
    const numbers = button("View numbers", () => openInspection("numbers", numbers));
    for (const control of [calls, numbers, report, inspectClose]) control.classList.add("icon-action");
    calls.append(ux.icon("forward")); numbers.append(ux.icon("forward"));
    report.prepend(ux.icon("reports")); inspectClose.prepend(ux.icon("back"));
    footer.append(calls, numbers, report);
    scopeRow.append(dateHint, scope);
    setup.append(title, chartControls, status, scopeRow, searchLabel);
    resultHeading.append(views);
    root.append(resultHeading, output, footer, inspect);
    function selectedCallCount(value) {
        return value && chartView() === "outcomes" && !value.nativePeriods && value.periods.later.changeSummary
            ? value.periods.later.rowIds.length : null;
    }
    function syncReport(value = null) {
        report.disabled = !createReport || !value || !(Object.values(value.periods).some(side => side.scenarioIds.length)
            || value.nativePeriods?.rows.length || value.nativePeriods?.refinement?.contextConversationRefs.length);
        report.hidden = false;
        calls.disabled = numbers.disabled = !value;
        const n = selectedCallCount(value);
        calls.hidden = !!value && !value.nativePeriods && !value.periods.baseline.rowIds.length && !value.periods.later.rowIds.length;
        callLabel.data = n === 0 && value.periods.baseline.rowIds.length ? `View ${number(value.periods.baseline.rowIds.length)} baseline ${value.periods.baseline.rowIds.length === 1 ? "call" : "calls"}`
            : n !== null ? `View ${counted(n, "call")}` : value && value.definitions.layer !== "tool" ? "View records" : "View calls";
    }
    function clearResults() {
        acceptedPublication = null;
        resultHeading.querySelector(".chart-download")?.remove();
        syncReport(); resultHeading.hidden = true; resultTitle.textContent = "Comparison results";
        output.replaceChildren(); output.removeAttribute("aria-busy"); inspectBody.replaceChildren(); closeInspection();
        onPairChange?.(null);
    }
    toggle.setAttribute("aria-controls", setup === root ? root.id : `${setup.id} ${root.id}`);
    // Capture the activation before the enclosing drawer returns focus to its opener.
    doc.addEventListener("click", event => {
        if (!event.isTrusted || !toggle.contains(event.target)) return;
        const publication = publicationToken();
        if (!publicationCurrent(publication)) { entryIntent = null; return; }
        entryIntent = shown ? null : { readingIntent: getContext().readingIntent, focus: doc.activeElement, activating: true,
            publication, drawerReturn: toggle.closest("#navigationDrawer[open]") ? doc.getElementById("navigationToggle") : null };
    }, { capture: true });
    doc.addEventListener("focusin", event => {
        if (!entryIntent || !event.isTrusted) return;
        if (entryIntent.activating && event.target === entryIntent.drawerReturn) entryIntent.focus = event.target;
        else if (event.target !== entryIntent.focus) entryIntent = null;
    }, { capture: true });
    function focusEntry(context) {
        const intent = entryIntent;
        if (!intent?.ready) return;
        if (!publicationCurrent(intent.publication)) { withdrawAccess(); return; }
        if (intent.navigation !== context.navigationGeneration || intent.readingIntent !== context.readingIntent
            || context.route.view !== "analyze" || context.route.compare !== "periods") { entryIntent = null; return; }
        const target = datesButton;
        if (!target.checkVisibility() || target.matches(":disabled") || target.closest("[inert]")) return;
        entryIntent = null;
        target.focus();
    }
    toggle.addEventListener("click", event => {
        if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        if (!publicationCurrent(publicationToken())) return;
        const intent = entryIntent;
        if (intent) {
            intent.activating = false;
            intent.navigation = getContext().navigationGeneration + 1;
        }
        const pending = open();
        if (!intent || entryIntent !== intent) return;
        const finished = loaded => {
            if (entryIntent !== intent) return;
            if (!publicationCurrent(intent.publication)) { withdrawAccess(); return; }
            if (loaded === false) { entryIntent = null; return; }
            intent.ready = true; focusEntry(getContext());
        };
        // The existing navigation finishes its own focus handoff before entry is oriented.
        if (pending instanceof Promise) pending.then(finished);
        else finished(pending);
    });
    form.addEventListener("submit", event => {
        event.preventDefault();
        const publication = publicationToken();
        if (!publicationCurrent(publication)) return;
        try {
            const context = getContext();
            if (!calendars.a.valid() || !calendars.b.valid()) throw new RangeError("Choose valid start and end dates for both periods.");
            const changes = Object.fromEntries(Object.entries(calendars).flatMap(([side, editor]) => [
                [side + "From", editor.value().from], [side + "To", editor.value().to],
            ]));
            if (!publicationCurrent(publication)) { withdrawAccess(); return; }
            completionIntent = { side: calendarSide, readingIntent: context.readingIntent, publication,
                key: signature({ ...context, route: { ...context.route, ...changes, compare: "periods" } }) };
            calendarChoices.close();
            completionIntent.trigger = doc.activeElement;
            requestKey = ""; navigate({ ...changes, compare: "periods" });
        } catch (error) {
            if (!publicationCurrent(publication)) { withdrawAccess(); return; }
            completionIntent = null;
            setStatus(error.message, "error");
        }
    });
    async function ready(started, publication) {
        if (!contractPromise) contractPromise = Promise.all([
            import("/assets/assessment-contract.mjs"), import("/assets/period-comparison-math.mjs"),
            import("/assets/report-result-contract.mjs"),
        ]);
        const pending = contractPromise;
        try {
            const [contract, { comparePeriodCohorts, validateNativePeriods }, resultContract] = await pending;
            if (!readCurrent(started, publication)) return false;
            if (!machine) {
                machine = createState({ time, search, contract, projection, categories, comparePeriodCohorts, validateNativePeriods, resultContract, typedText });
                metricSlotKey = contract.metricSlotKey;
                resultObservationHasError = resultContract.reportObservationHasError;
            }
            return true;
        } catch (error) {
            if (contractPromise === pending) contractPromise = null;
            throw error;
        }
    }
    const periods = route => ({ baseline: { from: route.aFrom, to: route.aTo }, later: { from: route.bFrom, to: route.bTo } });
    function signature(context) {
        return JSON.stringify([context.route.view, context.route.compare, context.snapshot?.revision, context.snapshot?.nativeRead?.revision, context.snapshot?.assessment?.basis,
            context.snapshot?.assessment?.source, context.options, periods(context.route), context.search, context.route.withinServices, context.semanticSearch,
            context.nativeView?.viewId, context.nativeView?.sourceRevision, context.nativeView?.textSelection?.membershipRef, context.nativeView?.groupId]);
    }
    function dataTable(caption, headers, rows, rowHeadings = true) {
        const node = el("table"), head = el("thead"), line = el("tr"), body = el("tbody");
        node.append(el("caption", caption, "visually-hidden"));
        for (const label of headers) { const th = el("th", label); th.scope = "col"; line.append(th); }
        head.append(line);
        for (const cells of rows) {
            const tr = el("tr");
            cells.forEach((value, index) => {
                const heading = !index && rowHeadings, cell = el(heading ? "th" : "td");
                if (heading) cell.scope = "row"; else cell.dataset.label = headers[index];
                if (value instanceof doc.defaultView.Node) cell.append(value); else cell.textContent = value;
                tr.append(cell);
            });
            body.append(tr);
        }
        node.append(head, body); return node;
    }
    function table(caption, headers, rows) {
        const wrap = el("div", undefined, "period-comparison-table");
        wrap.tabIndex = 0; wrap.setAttribute("role", "region"); wrap.setAttribute("aria-label", caption);
        wrap.append(dataTable(caption, headers, rows)); return wrap;
    }
    function alignOutcomeReadings(table) {
        const columns = el("colgroup");
        for (const width of ["34%", "22%", "22%", "22%"]) {
            const col = el("col"); col.style.width = width; columns.append(col);
        }
        table.tHead.before(columns);
        return table;
    }
    function periodReadings(caption, headers, rows) {
        const readings = dataTable(caption, headers, rows);
        readings.className = "compare-period-readings";
        return alignOutcomeReadings(readings);
    }
    const signed = value => value === null ? "Not comparable" : `${value > 0 ? "+" : ""}${number(value)}`;
    const duration = value => assessmentFactories.timing.duration(value);
    const durationChange = value => assessmentFactories.createReportComparison().formatChange(value, "ms");
    const counted = (value, unit) => `${number(value)} ${unit}${value === 1 ? "" : "s"}`;
    const numeric = text => el("span", text, "compare-number");
    const identity = name => el("span", name, "compare-period-name");
    const share = (numerator, denominator) => presentation.rates({ count: denominator, success: numerator },
        { count: denominator, success: numerator }, "success")[0] ?? "Unavailable";
    const chartView = () => ["timeline", "tools", "timing"].includes(getContext().route.comparisonView) ? getContext().route.comparisonView : "outcomes";
    const presentationKey = () => JSON.stringify([chartView(), getContext().route.comparisonFocus, getContext().route.chart, getContext().snapshot?.modelNames]);
    function focusedLabels(labels) {
        const focus = getContext().route.comparisonFocus;
        return Object.fromEntries(Object.entries(labels).filter(([key]) => !focus
            || focus === "errors" && ["failure", "transport"].includes(key) || focus === "completed" && key === "success"));
    }
    function syncChoices() {
        const { route, options } = getContext();
        const authors = options.filters.promptAuthors;
        quick.value = options.filters.outcomes?.length || authors?.length && route.comparisonFocus ? "custom" : route.comparisonFocus === "errors" ? "errors"
            : route.comparisonFocus === "completed" ? "completed" : authors?.length === 1 && authors[0] === "user" ? "mine"
                : authors?.length === 1 && authors[0] === "agent" ? "agent" : authors?.length ? "custom" : "all";
        const combination = [
            route.comparisonFocus === "completed" ? "Completed calls" : route.comparisonFocus === "errors" ? "Errors & failures" : "",
            ...(options.filters.outcomes ?? []).map(outcome => results.labels(options.layer)[outcome]),
            ...(authors ?? []).filter(author => author !== "unknown").map(author => author === "user" ? "Human prompts" : "Agent prompts"),
        ].filter(Boolean);
        quick.querySelector('[value="custom"]').textContent = combination.join(" + ") || "Custom activity";
        quick.dataset.preset = quick.value;
        for (const control of views.children) control.setAttribute("aria-pressed", String(control.dataset.comparisonView === chartView()));
        bucketControl.value = options.bucket; groupingControl.value = route.chart === "endpoint" ? "endpoint" : route.chart === "workload" ? "workload" : "tool";
        for (const [control, selected] of [[serviceControl, options.filters.services ?? []], [withinControl, route.withinServices?.split(",") ?? []]]) {
            for (const option of control.options) option.selected = selected.length ? selected.includes(option.value) : option.value === "";
        }
        missingControl.value = String(options.filters.includeMissingService === true);
        missingControl.disabled = !options.filters.services?.length;
        const endpoints = getContext().snapshot?.analytics?.filterOptions?.endpoints ?? [];
        const key = JSON.stringify(endpoints);
        if (endpointControl.dataset.optionsSignature !== key) {
            endpointControl.replaceChildren(...[["", "All paths and operations"], ...endpoints.map(item => [item.id, item.label])].map(([value, label]) => {
                const option = el("option", label); option.value = value; return option;
            }));
            endpointControl.dataset.optionsSignature = key;
        }
        endpointControl.value = route.endpoint || "";
        syncFilters();
    }
    function mark(label, content, action) {
        const node = button("", action); node.className = "comparison-chart-mark";
        node.setAttribute("aria-label", label); node.append(content);
        ux.tooltip(node, label, { placement: "top", tone: "contrast" });
        return node;
    }
    function chartRows(value) {
        const grouping = getContext().route.chart === "endpoint" ? "endpoint" : getContext().route.chart === "workload" ? "workload" : "tool";
        const by = chartView() === "tools" ? grouping : null;
        return Object.fromEntries(Object.entries(value.periods).map(([key, side]) => [key, by ? projection.groupRows(side.analytics.rows, by) : side.analytics.timeSeries.points]));
    }
    function plottedPanel(value, sides, names) {
        const timeline = chartView() === "timeline", interval = value.options.bucket;
        const timelineTitle = ["week", "month"].includes(interval) ? `Activity by ${interval}` : "Activity over time";
        const node = panel(timeline ? timelineTitle : "Recorded activity by " + (getContext().route.chart === "endpoint" ? "path or operation" : getContext().route.chart === "workload" ? "category" : "tool"),
            timeline ? "comparison-timeline" : "comparison-breakdown");
        const rows = chartRows(value), maximum = Math.max(0, ...Object.values(rows).flat().map(row => row.count));
        node.append(el("p", `${value.definitions.layer === "tool" ? "Call" : "Record"} count scale: 0 to ${number(maximum)}. Shares use each period's total.`, "compare-caption comparison-scale"));
        if (timeline) {
            node.append(el("p", value.periods.baseline.analytics.timeSeries.gapMeaning, "compare-caption"));
            for (const [index, [key, side]] of sides.entries()) {
                const line = el("div", undefined, "comparison-timeline-series");
                line.append(el("h4", names[index].label));
                const bars = el("div", undefined, "comparison-timeline-bars");
                bars.setAttribute("role", "group"); bars.setAttribute("aria-label", names[index].label + " timeline");
                for (const point of rows[key]) {
                    const text = `${point.from} to ${point.to}: ${number(point.count)} of ${number(side.rowIds.length)} ${value.definitions.unit} in ${names[index].label}.`;
                    const body = el("span", undefined, "comparison-time-point"), bar = el("span", undefined, "comparison-time-bar");
                    bar.style.height = `${maximum ? point.count / maximum * 100 : 0}%`;
                    const paint = el("span", undefined, "comparison-time-track"); paint.append(bar);
                    body.append(numeric(number(point.count)), paint, el("span", time.formatDate(point.date, value.timeContext), "comparison-time-date"));
                    const control = mark(text, body, () => openInspection("calls", control, { side: key, ids: point.drilldownIds, label: point.from + " to " + point.to }));
                    bars.append(control);
                }
                if (!rows[key].length) bars.append(el("p", "No dated records in this period.", "compare-empty"));
                line.append(bars); node.append(line);
            }
        } else {
            const ids = [...new Set(Object.values(rows).flat().map(row => row.id))];
            for (const id of ids) {
                const peers = sides.map(([key]) => rows[key].find(row => row.id === id));
                const label = peers.find(Boolean).label, group = el("div", undefined, "comparison-group");
                group.append(el("h4", label));
                group.append(el("p", `Change: ${signed((peers[1]?.count ?? 0) - (peers[0]?.count ?? 0))} ${results.columnUnit(value.definitions.layer, 2)}.`, "compare-caption"));
                for (const [index, [key, side]] of sides.entries()) {
                    const fact = peers[index], count = fact?.count ?? 0, peer = peers[1 - index]?.count ?? 0;
                    const text = `${label}, ${names[index].label}: ${count} of ${side.rowIds.length} ${value.definitions.unit}; ${share(count, side.rowIds.length)}. Change: ${signed(index ? count - peer : peer - count)} records.`;
                    const row = el("span", undefined, "comparison-group-value"), track = el("span", undefined, "comparison-group-track");
                    const bar = el("span", undefined, "comparison-group-bar"); bar.style.width = `${maximum ? count / maximum * 100 : 0}%`; track.append(bar);
                    const period = identity(names[index].label);
                    period.append(el("span", `${number(side.rowIds.length)} ${results.columnUnit(value.definitions.layer, side.rowIds.length)} total`, "compare-value-detail"));
                    row.append(period, track, ux.countShare({ count, percentage: share(count, side.rowIds.length) }));
                    const control = mark(text, row, () => openInspection("calls", control, { side: key, ids: fact?.drilldownIds ?? [], label }));
                    group.append(control);
                }
                node.append(group);
            }
            if (!ids.length) node.append(el("p", "No matching records in either period.", "compare-empty"));
        }
        return node;
    }
    const changeMeasures = [
        { label: "Share of interactions with an error or failure", issue: true, share: true },
        { label: "Matching interactions", interactions: true },
        { label: "Tool calls" },
        { label: "Failed tool calls", failed: true },
    ];
    function measureReading(measure, side) {
        const { affected, interactions, issueRowIds } = side.changeSummary;
        const ids = measure.issue ? issueRowIds : measure.failed
            ? side.analytics.rows.filter(row => row.outcome === "failure").map(row => row.id) : side.rowIds;
        const value = measure.share ? interactions ? affected * 100 / interactions : null : measure.interactions ? interactions : ids.length;
        const label = `View ${counted(ids.length, "call")}${measure.issue ? " with errors or failures" : measure.failed ? " that failed" : ""}`;
        return { ids, value, label };
    }
    function changesPanel(sides) {
        const node = panel("What changed", "compare-changes");
        const percentage = new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 });
        const rows = changeMeasures.map((measure, index) => {
            const values = [], affected = [];
            const cells = sides.map(([key, side]) => {
                const summary = side.changeSummary;
                const { ids, value, label } = measureReading(measure, side);
                values.push(value); affected.push(summary.affected);
                const text = measure.share ? value === null ? "No interactions" : percentage.format(value) + "%" : number(value);
                const cell = el("div", undefined, "compare-change-value");
                if (ids.length) {
                    const action = button(text, () => openInspection("calls", action, { side: key, index, label }));
                    action.id = `compareChange-${index}-${key}`;
                    action.setAttribute("aria-label", `${measure.label}, ${key === "baseline" ? "baseline" : "selected"}: ${text}. ${label}`);
                    cell.append(action);
                } else cell.append(numeric(text));
                if (measure.share && value !== null) cell.append(el("span", `${number(summary.affected)} of ${counted(summary.interactions, "interaction")}`, "compare-value-detail"));
                return cell;
            });
            const delta = values.some(value => value === null) ? null : values[1] - values[0];
            const change = el("div", undefined, "compare-change-value");
            if (measure.share) {
                const sign = delta > 0 ? "+" : delta < 0 ? "−" : "";
                const magnitude = Math.abs(delta);
                const count = affected[1] - affected[0];
                if (delta === null) {
                    change.append(numeric(count ? `${number(Math.abs(count))} ${count > 0 ? "more" : "fewer"} affected interaction${Math.abs(count) === 1 ? "" : "s"}` : "No change in count"),
                        el("span", values.every(v => v === null) ? "Neither period has a percentage to compare" : `No ${values[0] === null ? "baseline" : "selected-period"} percentage to compare`, "compare-value-detail"));
                } else change.append(numeric(`${sign}${magnitude > 0 && magnitude < 0.1 ? "<0.1" : percentage.format(magnitude)} pp`),
                    el("span", `${signed(count)} affected interaction${Math.abs(count) === 1 ? "" : "s"}`, "compare-value-detail"));
            } else change.append(numeric(signed(delta)));
            // The measure names the row; the control says what it opens.
            const detail = button("Each period", () => openInspection("measure", detail, { index }));
            detail.id = `compareChangeMeasure${index}`;
            detail.classList.add("icon-action", "compare-measure-open");
            detail.setAttribute("aria-label", `${measure.label}: each period's value and calls`);
            detail.append(ux.icon("forward"));
            const name = el("div", undefined, "compare-measure-name");
            name.append(el("span", measure.label), detail);
            return [name, ...cells, change];
        });
        node.append(periodReadings("Change from baseline to selected period", ["Measure", "Baseline", "Selected", "Change"], rows));
        return node;
    }
    function numbersPanel(value, sides, names) {
        const view = chartView();
        if (view === "timing") {
            const section = el("div"); section.append(matchingTimingPanel(value, names), wholeTimingPanel(value, sides, names)); return section;
        }
        if (view === "outcomes") {
            const section = el("div");
            section.append(table("Exact outcome counts and shares", ["Outcome", ...names.map(name => name.label), "Change (percentage points)"],
                Object.entries(focusedLabels(results.labels(value.definitions.layer))).map(([key, label]) => {
                    const rates = sides.map(([, side]) => side.analytics.resultFacet.totals.count ? side.analytics.totals[key] * 100 / side.analytics.resultFacet.totals.count : null);
                    return [label, ...sides.map(([, side]) => `${side.analytics.totals[key]} of ${side.analytics.resultFacet.totals.count} (${share(side.analytics.totals[key], side.analytics.resultFacet.totals.count)})`),
                        rates.every(rate => rate !== null) ? deltaNode(rates[1] - rates[0], "pp") : "Not comparable"];
                })));
            if (value.resultComparison?.groups.length) section.append(table("Recorded application/API errors",
                ["Source and period", "Calls with recorded errors", "Selected calls", "Application results available", "Application results unavailable"],
                value.resultComparison.groups.flatMap(group => sides.map(([key], index) => {
                    const fact = group[key], errors = value.periods[key].resultFacts.calls.filter(call => call.source === group.source
                        && call.observations.some(resultObservationHasError)).length;
                    return [`${group.source}, ${names[index].label}`, fact ? number(errors) : "Unavailable", fact ? number(fact.calls) : "Unavailable",
                        fact ? number(fact.application.known) : "Unavailable", fact ? number(fact.application.unknown) : "Unavailable"];
                }))));
            return section;
        }
        const rows = chartRows(value);
        return table(view === "timeline" ? "Exact timeline values" : "Exact breakdown values",
            ["Period", view === "timeline" ? "Civil dates" : "Group", "Records", "Period denominator", "Share"],
            sides.flatMap(([key, side], index) => rows[key].map(row => [names[index].label, view === "timeline" ? `${row.from} to ${row.to}` : row.label,
                number(row.count), number(side.rowIds.length), share(row.count, side.rowIds.length)])));
    }
    function openInspection(kind, trigger, narrowing, { focus = true } = {}) {
        const publication = acceptedPublication;
        const value = consumer();
        if (!value) return;
        const sides = [["baseline", value.periods.baseline, "A"], ["later", value.periods.later, "B"]];
        const names = readingRoles;
        inspectionTrigger = trigger; inspected = { kind, narrowing, key: inspectionKey(value) };
        inspectTitle.textContent = kind === "numbers" ? "Exact numbers" : narrowing ? narrowing.label : value.definitions.layer === "tool" ? "Calls in both periods" : "Records in both periods";
        if (kind === "measure") {
            const index = narrowing.index;
            const measure = changeMeasures[index];
            if (!measure || sides.some(([, side]) => !side.changeSummary)) return;
            const title = measure.label, units = measure.share || measure.interactions ? "interaction" : "call";
            const rows = sides.map(([key, side]) => {
                const { interactions, affected } = side.changeSummary;
                const { ids, value: measured, label } = measureReading(measure, side);
                const amount = measure.share ? measured === null ? "No interactions to calculate a percentage" : `${number(measured)}% (${number(affected)} of ${counted(interactions, units)})` : counted(measured, units);
                const action = button(label, () => openInspection("calls", trigger, { side: key, index, label }));
                action.classList.add("icon-action"); action.append(ux.icon("forward")); action.disabled = !ids.length;
                return [key === "baseline" ? "Baseline" : "Selected", time.formatCivilRange(side.range.from, side.range.to, value.timeContext), amount, action];
            });
            inspectTitle.textContent = title;
            inspectBody.replaceChildren(table(title, ["Period", "Dates", "Value", "Calls"], rows));
        } else if (kind === "numbers") inspectBody.replaceChildren(numbersPanel(value, sides, names));
        else {
            const readingSides = narrowing ? sides.map(([key, side, name]) => {
                const measure = changeMeasures[narrowing.index];
                const ids = new Set(measure && side.changeSummary ? measureReading(measure, side).ids : key === narrowing.side ? narrowing.ids : []);
                const rows = side.analytics.rows.filter(row => ids.has(row.id));
                const scenarioIds = [...new Set(rows.map(row => row.scenarioId))];
                const unmappedScenarioIds = side.unmappedScenarioIds.filter(id => scenarioIds.includes(id));
                const interactionRefs = [...new Set(side.reviewStatusRevisions.filter(item =>
                    scenarioIds.includes(item.scenarioId) && !unmappedScenarioIds.includes(item.scenarioId)).map(item => item.interactionRef))];
                const analytics = { ...side.analytics, ...projection.project(rows, {
                    ...value.options, filters: { ...value.options.filters, ...side.range }, groupBy: side.analytics.groupBy,
                    bucket: side.analytics.timeSeries.bucket, dateRange: side.dateRange, timeContext: value.timeContext,
                    timelineFrom: undefined, timelineLimit: 400, completeTimeline: true,
                }, getContext().snapshot.scenarios) };
                if (analytics.apiCoverage) analytics.apiCoverage = projection.apiCoverage(
                    analytics.apiCoverage.calls.filter(call => call.resultIds.some(id => ids.has(id))), rows);
                return [key, { ...side, analytics, rowIds: rows.map(row => row.id), scenarioIds,
                    interactionRefs, unmappedScenarioIds, inspectionNarrowed: true }, name];
            }) : sides;
            if (narrowing) selectedPeriod = narrowing.side;
            const records = recordPanel(value, readingSides, results.labels(value.definitions.layer), rosterKey, names, generation, publication);
            if (!publicationCurrent(publication)) return;
            inspectBody.replaceChildren(records);
        }
        if (!publicationCurrent(publication)) return;
        inspect.hidden = false;
        if (focus) { inspectTitle.focus({ preventScroll: true }); inspect.scrollIntoView({ block: "start" }); }
    }
    function deltaNode(value, unit, lowerIsBetter = false) {
        const smallShare = value !== null && value !== 0 && Math.abs(value) < 0.01 && unit === "pp";
        const text = value === null ? "Not comparable" : smallShare
            ? `${value > 0 ? "+" : ""}${assessmentFactories.createReportComparison().formatValue(value, "percentage-points")}` : unit.startsWith("ms")
            ? `${durationChange(value)}${unit.slice(2)}` : `${signed(value)} ${unit}`;
        const node = el("span", text, "compare-delta");
        if (lowerIsBetter && value !== null && value !== 0) node.classList.add(value > 0 ? "compare-worse" : "compare-better");
        return node;
    }
    function panel(name, className) {
        const node = el("section", undefined, `compare-panel ${className}`);
        node.append(el("h3", name)); return node;
    }
    function syncOutcomeChoices(value = null) {
        if (!publicationCurrent(publicationToken())) return;
        const control = doc.getElementById("outcomeFilter"), labels = results.labels(getContext().options.layer);
        outcomeLayer = getContext().options.layer;
        if (doc.getElementById("outcomeFilter-control")?.getAttribute("aria-expanded") === "true") return;
        const a = value?.periods.baseline.analytics.resultFacet.totals, b = value?.periods.later.analytics.resultFacet.totals;
        for (const option of control.options) {
            const count = a && b ? `A: ${number(a[option.value])}; B: ${number(b[option.value])}` : null;
            option.textContent = labels[option.value] + (count ? ` (${count})` : "");
            option.dataset.optionLabel = labels[option.value];
            if (count) option.dataset.count = count;
            else delete option.dataset.count;
        }
        control.dataset.allLabel = "All results";
        // Ordinary renderControls must rebuild its own date-scoped labels on exit.
        delete control.dataset.optionsSignature;
        const serviceScope = doc.getElementById("serviceFocusScope");
        if (serviceScope) serviceScope.textContent = "Known service matches and missing-service context are counted separately in the results.";
        syncFilters();
    }
    function resultNote(side, source) {
        const calls = side.resultFacts?.calls.filter(call => call.source === source) ?? [];
        if (!calls.length) return "";
        const errors = calls.filter(call => call.observations.some(resultObservationHasError));
        // The broader error measure also includes timeouts and call-level diagnostics.
        const returned = errors.every(call => call.observations.some(o =>
            resultObservationHasError({applicationError:o.applicationError, statusCode:o.statusCode,
                returnedEntries:o.returnedEntries?.filter(entry => !entry.statusConflict), errorDetailVersion:o.errorDetailVersion})));
        const incomplete = calls.some(call => call.observations.some(o => o.contentStatus === "partial"
            || o.resultCount !== null && o.retainedResultCount !== null && o.resultCount > o.retainedResultCount));
        const missing = calls.filter(call => call.observations.every(o => !resultObservationHasError(o)
            && o.resultVersion === null && !o.returnedEntries?.length)).length;
        const note = !errors.length ? "" : returned ? `${counted(errors.length,"call")} returned ${errors.length === 1 ? "an error" : "errors"}.`
            : `${counted(errors.length,"call")} had ${errors.length === 1 ? "a recorded error" : "recorded errors"}.`;
        const limit = missing === calls.length ? "No result details recorded."
            : missing || incomplete ? "Some result details are missing." : "";
        return [note, limit].filter(Boolean).join(" ");
    }
    function outcomePanel(value, sides, labels, names) {
        labels = focusedLabels(labels);
        const tool = value.definitions.layer === "tool";
        const node = panel(tool ? "Call results" : "Recorded results", "compare-outcomes");
        node.dataset.resultLayer = value.definitions.layer;
        const a = sides[0][1], b = sides[1][1], noun = results.columnUnit(value.definitions.layer, 2);
        const denominators = [a, b].map(side => side.analytics.resultFacet.totals.count);
        const rates = Object.fromEntries(Object.keys(results.labels(value.definitions.layer)).map(key => [key,
            presentation.rates({ ...a.analytics.totals, count: denominators[0] }, { ...b.analytics.totals, count: denominators[1] }, key)]));
        const selectedOutcomes = value.options.filters.outcomes;
        const subject = getContext().route.comparisonFocus === "completed" ? "success"
            : selectedOutcomes?.length && !selectedOutcomes.includes("failure") ? selectedOutcomes[0] : "failure";
        const outcomeChange = key => denominators.every(count => count > 0)
            ? b.analytics.totals[key] * 100 / denominators[1] - a.analytics.totals[key] * 100 / denominators[0] : null;
        const failure = tool && ["success", "failure"].includes(subject) ? subject === "success" ? "completed" : "failed"
            : `were recorded as "${results.labels(value.definitions.layer)[subject]}"`;
        const maximum = Math.max(...denominators);
        const summary = el("div",undefined,"compare-result-pair");
        summary.append(node.firstElementChild); node.append(summary);
        for (const [index, [, side]] of sides.entries()) {
            const row = el("div", undefined, "compare-outcome-row"), heading = el("div", undefined, "compare-bar-heading");
            row.setAttribute("role","group"); row.setAttribute("aria-label",names[index].label);
            if (!side.rowIds.length) {
                const reference = denominators[index];
                heading.append(el("span", reference && selectedOutcomes?.length
                    ? `No ${noun} match the outcome filter (${counted(reference, tool ? "call" : "record")} before filtering).`
                    : `No ${noun} match these dates.`, "compare-empty-side"));
                row.append(heading); summary.append(row); continue;
            }
            const count = side.analytics.totals[subject], reference = denominators[index];
            heading.append(numeric(value.definitions.layer === "code-reference" ? `${counted(side.rowIds.length,"reference")} · execution not observed`
                : `${number(count)} of ${number(reference)} ${results.columnUnit(value.definitions.layer,reference)} ${failure}`));
            const bar = el("div", undefined, "compare-outcome-bar"); bar.setAttribute("role", "group");
            bar.setAttribute("aria-label", `${names[index].label}: ` + Object.entries(labels).map(([key, label]) =>
                `${label} ${side.analytics.totals[key]} (${rates[key][index] ?? "Not applicable"})`).join(", "));
            for (const key of Object.keys(labels)) {
                if (!side.analytics.totals[key]) continue;
                const text = `${names[index].label}: ${labels[key]}, ${side.analytics.totals[key]} of ${denominators[index]} ${value.definitions.unit} (${rates[key][index] ?? "share unavailable"}). Change: ${deltaNode(outcomeChange(key), "pp").textContent}.`;
                const segment = mark(text, el("span", undefined, "compare-outcome-paint compare-mark-" + key),
                    () => openInspection("calls", segment, { side: sides[index][0],
                        ids: side.analytics.rows.filter(row => row.outcome === key).map(row => row.id), label: labels[key] }));
                segment.dataset.outcome = key; segment.style.width = `${side.analytics.totals[key] * 100 / (maximum || 1)}%`;
                bar.append(segment);
            }
            row.append(heading, bar);
            const note = resultNote(side, "github-copilot");
            if (note) row.append(el("p",note,"compare-caption comparison-application-results"));
            summary.append(row);
        }
        const details = dataTable("Outcome shares and counts by period", ["Outcome", ...names.map(name => name.label), "Change"],
        Object.entries(labels).filter(([key]) => a.analytics.totals[key] || b.analytics.totals[key]).map(([key, label]) => {
            const heading = el("span");
            heading.append(el("span", undefined, "compare-swatch compare-mark-" + key), label);
            return [heading, ...sides.map(([sideKey, side], index) => {
                if (!denominators[index]) return el("span", "Not available", "compare-caption");
                const control = button("", () => openInspection("calls", control, { side: sideKey,
                    ids: side.analytics.rows.filter(row => row.outcome === key).map(row => row.id), label }));
                control.setAttribute("aria-label", `${names[index].label}, ${label}: ${rates[key][index] ?? "share unavailable"} (${side.analytics.totals[key]} of ${denominators[index]} ${noun})`);
                control.append(ux.countShare({ count: side.analytics.totals[key], percentage: rates[key][index] ?? "share unavailable" }));
                return control;
            }), outcomeChange(key) === null ? el("span","—","compare-no-rate") : deltaNode(outcomeChange(key),"pp")];
        }));
        details.className = "comparison-outcome-values compare-period-readings";
        node.append(alignOutcomeReadings(details));
        if (value.options.filters.outcomes?.length) node.append(el("p", "Percentages use counts before the outcome filter.", "compare-caption"));
        else if (getContext().route.comparisonFocus) node.append(el("p", `Percentages use all ${noun} in each period.`, "compare-caption"));
        return node;
    }
    function matchingTimingPanel(value, names) {
        const node = panel("Tool latency", "compare-latency");
        node.append(el("p", "Call start to completion; recorded timings only.", "compare-caption"));
        const matching = value.comparison.matchingCallTiming;
        if (!matching) {
            node.append(el("p", "Unavailable for this evidence layer. These records are not timed tool calls.", "compare-empty"));
            return node;
        }
        const rows = [];
        for (const [key, label] of [["median", "Typical call (median)"], ["p95", "95% finished within"]]) {
            const item = matching[key], cells = [label];
            const measurable = fact => fact.state === "available" && (key !== "p95" || fact.coverage.count > 1);
            const delta = item.delta && measurable(item.baseline) && measurable(item.later) ? item.delta.value : null;
            for (const [index, fact] of [item.baseline, item.later].entries()) {
                const cell = el("div", undefined, "compare-timing-value"), measured = numeric(measurable(fact) ? duration(fact.value)
                    : key === "p95" && fact.coverage.count === 1 ? "Not shown (one timing)" : "Not measured");
                if (index && delta !== null && delta !== 0) measured.classList.add(delta < 0 ? "compare-better" : "compare-worse");
                const text = `${label}, ${names[index].label}: ${measured.textContent}. ${fact.coverage.count} of ${fact.coverage.eligible} calls have timing. ${delta === null ? "Change unavailable." : `Change: ${durationChange(delta)}.`}`;
                const control = mark(text, measured, () => openInspection("calls", control, {
                    side: index ? "later" : "baseline",
                    ids: value.periods[index ? "later" : "baseline"].analytics.rows.filter(row => row.durationMs !== null).map(row => row.id),
                    label: names[index].label + ": timed calls",
                }));
                cell.append(control);
                if (index) cell.append(el("p", delta === null ? "Cannot compare" : delta === 0 ? "Unchanged"
                    : `${durationChange(delta)}\u00a0${delta < 0 ? "faster" : "slower"}`,
                "compare-value-detail" + (delta === null || delta === 0 ? "" : delta < 0 ? " compare-better" : " compare-worse")));
                cells.push(cell);
            }
            rows.push(cells);
        }
        const coverage = matching.median;
        rows.push(["Calls with timing", ...[coverage.baseline, coverage.later].map(fact => {
            const cell = el("div", undefined, "compare-timing-value"), missing = fact.coverage.eligible - fact.coverage.count;
            cell.append(numeric(`${number(fact.coverage.count)} of ${number(fact.coverage.eligible)}`));
            if (missing) cell.append(el("p", `${number(missing)} without timing`, "compare-value-detail"));
            return cell;
        })]);
        const values = dataTable("Tool latency by period", ["Measure", ...names.map(name => name.label)], rows);
        values.className = "compare-values-table";
        node.append(values);
        return node;
    }
    function recordPanel(value, sides, labels, membershipKey, names, started, publication) {
        const node = panel(value.definitions.layer === "tool" ? "Calls in each period" : "Records in each period", "compare-evidence");
        node.dataset.resultLayer = value.definitions.layer;
        node.dataset.viewKey = "period-evidence:" + membershipKey;
        const tabs = el("div", undefined, "compare-evidence-tabs"); tabs.setAttribute("role", "tablist"); tabs.setAttribute("aria-label", "Exact period records");
        const entries = [], records = new Map(getContext().snapshot.scenarios.map(record => [record.scenarioId, record]));
        const select = key => {
            selectedPeriod = key;
            for (const entry of entries) {
                const current = entry.key === key;
                entry.tab.setAttribute("aria-selected", String(current)); entry.tab.tabIndex = current ? 0 : -1;
                entry.body.hidden = !current;
            }
        };
        for (const [index, [key, side, name]] of sides.entries()) {
            const tab = button(`${names[index].label} (${number(side.rowIds.length)})`, () => {
                if (node.isConnected && readCurrent(started, publication)) select(key);
            });
            tab.id = "comparisonRecords" + name; tab.setAttribute("role", "tab");
            const body = el("section", undefined, "compare-record-panel"); body.id = "comparisonExactRecords" + name;
            body.dataset.periodSide = key; body.setAttribute("role", "tabpanel"); body.setAttribute("aria-labelledby", tab.id);
            tab.setAttribute("aria-controls", body.id);
            body.append(el("p", `${number(side.rowIds.length)} ${results.columnUnit(value.definitions.layer, side.rowIds.length)} across ${counted(side.interactionRefs.length, "interaction")}`, "compare-caption"));
            if (side.rowIds.length) {
                const exact = table(`${names[index].label}: ${number(side.rowIds.length)} exact ${results.columnUnit(value.definitions.layer, side.rowIds.length)}`,
                    [value.definitions.layer === "tool" ? "Call and interaction" : "Record and interaction", "Started", "Result", value.definitions.layer === "tool" ? "Latency" : "Duration"],
                    side.analytics.rows.map((row, rowIndex) => {
                        if (hiddenInteraction(row.scenarioId)) return ["Hidden interaction", "", "", ""];
                        const nameCell = el("div", undefined, "compare-record-identity"), link = recordLink(row, side, value);
                        const title = records.get(row.scenarioId)?.title, startedAt = time.formatTime(row.startedAt, value.timeContext);
                        const knownTool = typeof row.tool === "string" && row.tool.length > 0;
                        const toolName = knownTool ? row.tool : "Tool not recorded";
                        if (!knownTool) link.textContent = toolName;
                        link.classList.add("icon-action");
                        link.append(ux.icon("forward"));
                        link.id = `comparison-record-${name}-${row.id}`;
                        link.setAttribute("aria-label", `${toolName}, ${title || "Retained interaction"}, ${startedAt}, record ${rowIndex + 1}`);
                        link.addEventListener("click", event => {
                            if (link.isConnected && readCurrent(started, publication)) return;
                            event.preventDefault(); event.stopImmediatePropagation();
                        }, { capture: true });
                        nameCell.append(link);
                        if (title && (!knownTool || title !== `Recorded ${row.tool.replace(/^workiq-/, "")} scenario`))
                            nameCell.append(el("span", title, "compare-record-context"));
                        return [nameCell, startedAt,
                            el("span", labels[row.outcome], "compare-record-outcome compare-record-" + row.outcome),
                            row.durationMs === null ? el("span", "Not measured", "compare-caption") : numeric(duration(row.durationMs))];
                    }));
                exact.id = "comparison-record-scroll-" + name; body.append(exact);
            } else body.append(el("p", "No matching activity was found in this period.", "compare-empty"));
            if (side.unmappedScenarioIds.length) body.append(el("p", `${counted(side.unmappedScenarioIds.length, "request group")} could not be matched to an interaction.`, "compare-scope-note"));
            const services = side.analytics.serviceInvolvement;
            if (services.selection.services.length) {
                const coverage = el("p", undefined, "compare-caption compare-peer-facts compare-service-coverage");
                const known = el("span"), context = el("span");
                known.append("Known service matches: ", numeric(number(services.selection.knownMatchIds.length)));
                context.append("Missing-service context: ", numeric(counted(services.selection.contextOnlyIds.length, "record")));
                coverage.append(known, " ", context); body.append(coverage);
            }
            else if (services.missingDetailCount) body.append(el("p", `${counted(services.missingDetailCount, "matching record")} ${services.missingDetailCount === 1 ? "has" : "have"} missing service details.`, "compare-caption"));
            if (side.analytics.apiCoverage) body.append(el("p", `${side.analytics.apiCoverage.selectedResultUnits} matching returned entries; ${side.analytics.apiCoverage.eligibleToolCalls} ${side.inspectionNarrowed ? "parent calls for these entries" : "parent calls before outcome/path filters"}. Separate populations.`, "compare-caption"));
            entries.push({ key, tab, body }); tabs.append(tab);
            tab.addEventListener("keydown", event => {
                if (!node.isConnected || !readCurrent(started, publication)) return;
                if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
                event.preventDefault();
                const next = event.key === "Home" ? entries[0] : event.key === "End" ? entries[1] : entries.find(entry => entry.key !== key);
                select(next.key); next.tab.focus();
            });
        }
        node.append(tabs, ...entries.map(entry => entry.body)); select(selectedPeriod); return node;
    }
    function wholeTimingPanel(value, sides, names) {
        const node = panel("Timing of the full interactions", "compare-full-timing");
        node.querySelector("h3").id = "periodInteractionDetailsTitle";
        const counts = el("p", undefined, "compare-caption compare-peer-facts compare-interaction-counts");
        for (const [index, [, side]] of sides.entries()) {
            const fact = el("span");
            fact.append(`${names[index].label}: `, numeric(counted(side.interactionRefs.length, "interaction")));
            if (index) counts.append(" ");
            counts.append(fact);
        }
        node.append(counts, el("p", "Includes other calls in those interactions, even outside these dates or filters.", "compare-caption compare-population-note"));
        const formatter = assessmentFactories.createReportComparison();
        for (const item of value.comparison.metrics) {
            const section = el("section", undefined, "compare-whole-measure");
            const timed = sides.map(([key, side]) => {
                const metric = side.assessment.metrics.find(metric => metricSlotKey(metric) === item.key);
                return metric && item[key]?.kind === "duration" ? assessmentFactories.timing.fromMetric(metric) : null;
            });
            section.append(el("h4", timed.find(Boolean)?.label || formatter.comparisonLabel(item)));
            const cells = sides.map(([key], index) => {
                const fact = item[key], timing = timed[index], cell = el("div");
                if (fact?.state === "available" && timing) {
                    const typical = el("p");
                    if (timing.timed > 1) typical.textContent = `Typical (median): ${duration(timing.distribution.p50Ms)}`;
                    else typical.append(numeric(duration(timing.measurement.value)), " ", el("span", "(one timing)", "compare-observation"));
                    cell.append(typical);
                    if (timing.timed > 1) cell.append(el("p", `95% finished within: ${duration(timing.distribution.p95Ms)}`));
                } else {
                    const text = fact ? formatter.metricPresentation(fact, fact.metric, { includeOrigin: false }).value
                        : formatter.absentPeerLabel(item[key === "baseline" ? "later" : "baseline"]);
                    cell.append(el("p", text === "Not measured" ? "No timing recorded" : text));
                }
                const definition = formatter.sideDefinitionLabel(item, key);
                if (definition) cell.append(el("span", definition, "compare-caption"));
                cell.tabIndex = 0;
                ux.tooltip(cell, `${section.querySelector("h4").textContent}, ${names[index].label}. ${cell.textContent}. ${
                    timing ? `${timing.timed} of ${timing.eligible} ${timing.coverage.unit} have timing.` : "Timing coverage unavailable."}`,
                { helpOnActivate: true, tone: "contrast" });
                return cell;
            });
            const values = dataTable(section.querySelector("h4").textContent + " by period", names.map(name => name.label), [cells], false);
            values.className = "compare-whole-table";
            section.append(values);
            const coverage = timed.flatMap((timing, index) => {
                if (!timing) return [];
                const fact = el("span");
                fact.append(`${names[index].label}: `, numeric(`${timing.timed} of ${timing.eligible} ${timing.coverage.unit}`));
                return [fact];
            });
            if (coverage.length) {
                const line = el("div", undefined, "compare-caption compare-timing-coverage"), peers = el("p", undefined, "compare-peer-facts");
                coverage.forEach((fact, index) => { if (index) peers.append(" "); peers.append(fact); });
                line.append(el("span", "Timing recorded:"), " ", peers);
                section.append(line);
            }
            const change = el("p", undefined, "compare-caption");
            const delta = item.result?.delta;
            if (item.result?.status === "incompatible") change.textContent = "These periods measured timing in different ways, so WIRE doesn't compare them. Read each period's typical time on its own.";
            else if (delta?.unit === "ms") change.textContent = delta.value === 0 ? "Typical time was unchanged."
                : `Typical time changed by ${durationChange(delta.value)} ${names[1].phrase} (${delta.value < 0 ? "faster" : "slower"}).`;
            else if (delta) change.append("Change: ", deltaNode(delta.value, delta.unit, true));
            if (change.hasChildNodes()) section.append(change);
            const warnings = item.result?.warnings.filter(code => !["partial-coverage", "coverage-decreased"].includes(code)) ?? [];
            if (warnings.length) section.append(el("p", warnings.map(code => formatter.warningLabel(code, item)).join("; "), "compare-caption"));
            node.append(section);
        }
        return node;
    }
    function paint(value, started, publication) {
        const { baseline: a, later: b } = value.periods, sides = [["baseline", a, "A"], ["later", b, "B"]];
        const names = readingRoles;
        const heading = chartView() === "outcomes" ? "Outcome comparison" : chartView() === "tools" ? "Activity breakdown"
            : chartView() === "timing" ? "Timing comparison" : "Activity timeline";
        const membershipKey = JSON.stringify([value.definitions.layer, a.rowIds, b.rowIds]);
        if (membershipKey !== rosterKey) { if (rosterKey !== null) selectedPeriod = "baseline"; rosterKey = membershipKey; }
        const dayCount = side => Math.round((Date.parse(side.range.to) - Date.parse(side.range.from)) / 86400000) + 1;
        const dateRange = side => time.formatCivilRange(side.range.from, side.range.to, value.timeContext);
        const pair = el("div", undefined, "compare-period-key");
        pair.setAttribute("role","group"); pair.setAttribute("aria-label","Comparison periods");
        for (const [index, [, side]] of sides.entries()) {
            const line = el("p");
            const role = index ? "b" : "a";
            const edit = button(dateRange(side), () => {
                if (readCurrent(started, publication) && edit.isConnected) calendarChoices.expand(edit);
            });
            edit.classList.add("icon-action");
            edit.dataset.editPeriod = role;
            edit.append(ux.icon("chevron"));
            edit.setAttribute("aria-haspopup", "dialog");
            edit.setAttribute("aria-label", `Change ${index ? "selected" : "baseline"} period: ${dateRange(side)}`);
            line.append(identity(periodRoles[role]), edit);
            if (dayCount(a) !== dayCount(b)) line.append(el("span", counted(dayCount(side), "day"), "compare-date-qualification"));
            pair.append(line);
        }
        if (chartView() === "outcomes" && (a.rowIds.length || b.rowIds.length) && !value.nativePeriods)
            pair.append(el("span", "Change", "compare-change-heading"));
        const content = doc.createDocumentFragment(); content.append(pair);
        resultHeading.querySelector(".chart-download")?.remove();
        if (value.nativePeriods) {
            const section = el("section", undefined, "compare-native");
            section.append(el("h3", "Microsoft activity"));
            if (a.rowIds.length || b.rowIds.length) section.append(el("p", "The charts show GitHub Copilot activity separately.", "compare-caption"));
            if (value.nativePeriods.summary.some(item => item.undated)) section.append(el("p",
                "Undated records are excluded from both periods.", "compare-caption"));
            if (value.nativePeriods.summary.some(item => item.unit === "message-representation-observation")) section.append(el("p",
                "Message dates are not call start times.", "compare-caption"));
            if (value.nativePeriods.refinement) section.append(el("p",
                `${counted(value.nativePeriods.refinement.contextConversationRefs.length, "matching conversation")} for context only; message counts by date are not established.`,
                "compare-caption"));
            const rows = value.nativePeriods.summary.flatMap(item => {
                const source = item.sourceId === "microsoft-365-chat" ? "Microsoft 365 Chat" : "Microsoft 365 Cowork";
                const unit = item.unit === "native-tool-call" ? "native calls" : item.unit === "native-returned-result-observation" ? "returned results" : "message observations";
                const outcomes = item.unit === "message-representation-observation" ? [] : ["success", "failure", "unknown", "other"]
                    .filter(key => item.baseline[key] || item.later[key]).map(key => {
                        const label = el("span", `${source}: ${unit} / ${key}`);
                        if (key === "failure") label.style.color = item.unit === "native-tool-call" ? "var(--tool-negative)" : "var(--screen-returned-issue)";
                        if (key === "success" && item.unit === "native-tool-call") label.style.color = "var(--tool-positive)";
                        return [label, number(item.baseline[key]), number(item.later[key]), signed(item.later[key] - item.baseline[key]), "-"];
                    });
                const periodCount = (entry, side) => {
                    const cell = el("div", number(entry.count));
                    const note = item.unit === "native-tool-call" && resultNote(side,item.sourceId);
                    if (note) cell.append(el("p",note,"compare-caption"));
                    return cell;
                };
                return [[`${source}: ${unit}`, periodCount(item.baseline,a), periodCount(item.later,b),
                    signed(item.later.count - item.baseline.count), number(item.undated)], ...outcomes];
            });
            section.append(rows.length ? table("Microsoft period populations", ["Source and measure", "Baseline", "Selected", "Change", "Undated"], rows)
                : el("p", "No Microsoft observations match this source, record type and filter selection.", "compare-empty"));
            content.append(section);
        }
        const nativeDatesUnavailable = (!value.options.filters.sources?.length
            || value.options.filters.sources.some(source => source.startsWith("microsoft-365-")))
            && sides.some(([, side]) => side.analytics.measurementEligibility?.nativeActivityDates === "unqualified");
        if (nativeDatesUnavailable && !value.nativePeriods) content.append(el("p",
            "Microsoft call dates are unavailable; undated calls are excluded from both periods.", "compare-scope-note"));
        if (value.definitions.layer !== "tool") content.append(el("p", results.unit(value.definitions.layer, 2), "compare-caption"));
        const sharedInteractions = a.interactionRefs.filter(ref => b.interactionRefs.includes(ref)).length, sharedRecords = value.comparison.outcomes.overlap.sharedCount;
        if (dayCount(a) !== dayCount(b)) content.append(el("p",
            "Totals are not adjusted for the different lengths.", "compare-scope-note compare-length-note"));
        if (sharedRecords || sharedInteractions) content.append(el("p",
            `${number(sharedRecords)} records and ${counted(sharedInteractions, "interaction")} appear in both periods.`, "compare-scope-note"));
        if (!a.rowIds.length && !b.rowIds.length) {
            const refs = sides.map(([, side]) => side.analytics.resultFacet.totals.count);
            content.append(el("p", value.nativePeriods ? "No GitHub records match these periods. Microsoft activity is shown separately."
                : nativeDatesUnavailable ? "No dated records match these periods. This is not a count of Microsoft calls."
                : refs.some(Boolean) && value.options.filters.outcomes?.length
                    ? `No ${results.columnUnit(value.definitions.layer, 2)} match the outcome filter in either period. Before that filter: ${number(refs[0])} in Baseline, ${number(refs[1])} in Selected.`
                    : `No ${results.columnUnit(value.definitions.layer, 2)} match either period. Check the dates or filters.`, "compare-empty"));
        } else {
            const labels = results.labels(value.definitions.layer), chart = el("div", undefined, "comparison-chart");
            chart.dataset.view = chartView();
            if (chartView() === "outcomes") {
                const outcomes = outcomePanel(value, sides, labels, names);
                if (!value.nativePeriods && sides.every(([, side]) => side.changeSummary)) {
                    const readings = el("div", undefined, "compare-outcome-readings");
                    readings.append(outcomes, changesPanel(sides)); chart.append(readings);
                } else chart.append(outcomes);
            } else if (chartView() === "timing") chart.append(matchingTimingPanel(value, names), wholeTimingPanel(value, sides, names));
            else chart.append(plottedPanel(value, sides, names));
            const plot = chart.querySelector(".compare-outcomes,.comparison-timeline,.comparison-breakdown");
            if (plot) {
                const download = chartDownload(() => readCurrent(started, publication) && output.contains(plot) ? {
                    title: heading, context: [doc.getElementById("comparisonAcceptedScope")?.textContent || "",
                        value.nativePeriods ? "GitHub Copilot only" : ""],
                    parts: [pair, plot],
                } : null);
                resultHeading.append(download);
            }
            content.append(chart);
        }
        if (a.usage && b.usage && (a.usage.eligible || b.usage.eligible)) {
            const section = panel("Token usage", "compare-usage"), periods = [a.usage,b.usage];
            const whole = periodReadings("Whole interactions with matching records",
                ["Measure", "Baseline", "Selected", "Change"], [
                    ["Metered tokens", ...periods.map(p => p.total === null ? "Not recorded" : number(p.total)),
                        periods.every(p => p.total !== null) ? signed(b.usage.total-a.usage.total) : "—"],
                    ["Metered / eligible", ...periods.map(p=>`${p.metered} / ${p.eligible}`), "—"],
                    ["Input read from cache", ...periods.map(p=>p.cacheReadShare===null?"Not recorded":`${number(p.cacheReadShare*100)}%`), "—"],
                ]);
            const models = [...new Set(periods.flatMap(p=>p.models.map(m=>m.model)))];
            const mix = periodReadings("Tokens by model", ["Model","Baseline","Selected","Change"], models.map(name=>{
                const pair = periods.map(p=>p.models.find(m=>m.model===name));
                return [modelNameNode(name),...pair.map(m=>m?`${number(m.total)} (${counted(m.interactions,"interaction")})`:"No recorded tokens"),
                    pair.every(Boolean) ? signed(pair[1].total-pair[0].total) : "—"];
            }));
            const findings = el("div"), choices = assessmentFactories.questionControls(doc, "compare", (key, choice) => {
                if (!section.isConnected || !readCurrent(started, publication)) return;
                usageChoice = {...usageChoice,[key]:choice}; showQuestion();
            });
            function showQuestion() {
                choices.sync(usageChoice); findings.replaceChildren();
                const {question,threshold} = usageChoice;
                if (question === "all") {
                    findings.append(whole);
                    if (models.length) findings.append(el("h3","Tokens by model"), mix);
                    return;
                }
                const pair = periods.map(p => p.questions[question === "tool" ? `tool-${threshold}` : question]);
                const groups = pair.map(p => new Map(p.groups.map(g => [g.label,g])));
                const labels = [...new Set(groups.flatMap(m => [...m.keys()]))];
                const format = n => n == null ? "No reading" : number(n);
                const name = question === "author" ? "Prompt author" : question === "model" ? "Model" : "Interactions that used";
                const headers = [name,"Baseline","Selected","Change"];
                const table = (caption, cells) => periodReadings(caption, headers, labels.map(label => [question === "model" ? modelNameNode(label) : label, ...cells(groups.map(m=>m.get(label)))]));
                if (!labels.length) { findings.append(el("p","No matching groups in either period.")); return; }
                if (question === "tool" && pair.some(p=>p.groups.reduce((n,g)=>n+g.eligible,0)>p.eligible))
                    findings.append(el("p","An interaction can appear under several tools.","compare-caption"));
                if (question === "tool" && pair.some(p=>p.unranked))
                    findings.append(el("p",`Without token counts: ${pair[0].unranked} baseline, ${pair[1].unranked} selected.`,"compare-caption"));
                findings.append(el("h3","Recorded tokens by group"),
                table("Recorded tokens by group", sides => {
                    const [first,second] = sides.map(s=>s?.total);
                    return [format(first),format(second),first == null || second == null ? "—" : signed(second-first)];
                }), el("h3","Per metered interaction"),
                table("Per metered interaction", sides => {
                    const pair = sides.map(s=>s?.metered ? s.total/s.metered : null);
                    return [...sides.map((s,i) => !s ? "No interactions" : `${format(pair[i])} (${s.metered} of ${s.eligible} metered)`),
                        pair.includes(null) ? "—" : signed(pair[1]-pair[0])];
                }));
                if (question === "model") findings.append(el("h3","Input read from cache"), table("Share of input read from cache", sides =>
                    [...sides.map(s => s?.cacheReadShare == null ? "Not recorded" : `${number(100*s.cacheReadShare)}%`),
                        sides.every(s=>s?.cacheReadShare != null) ? `${signed((sides[1].cacheReadShare-sides[0].cacheReadShare)*100)} pp` : "—"]));
                if (question === "tool") findings.append(el("h3","Returned Work IQ context"),table("Estimated tokens in returned Work IQ text", sides =>
                    [...sides.map(s => s?.context.tokens == null ? "Not recorded" : `~${number(s.context.tokens)} (${s.context.sized} / ${s.context.calls} calls)`),
                        sides.every(s=>s?.context.tokens != null && s.context.sized === s.context.calls) ? `~${signed(sides[1].context.tokens-sides[0].context.tokens)}` : "—"]));
            }
            showQuestion();
            section.append(choices.host, findings);
            content.append(section);
        }
        if (a.promptSizes && b.promptSizes && [a,b].some(side => Object.values(side.promptSizes).some(group => group.eligible))) {
            const section = panel("Prompt size", "compare-prompt-size");
            const rows = [["user", "Human"], ["agent", "Agent"]].map(([actor, label]) => {
                const sides = [a.promptSizes[actor], b.promptSizes[actor]];
                return [label, ...sides.map(s => `${s.measured ? counted(s.bytes.median, "byte") : "Not measured"} (${number(s.measured)} of ${number(s.eligible)} measured)`),
                    sides.every(s => s.measured) ? `${signed(sides[1].bytes.median - sides[0].bytes.median)} bytes` : "Not comparable"];
            });
            section.append(periodReadings("Median size of retained original prompts", ["Prompt author", "Baseline", "Selected", "Change"], rows));
            // Prompts WIRE couldn't read a sender for are in neither row; say how many rather than letting the totals shrink.
            const unread = [a, b].map(side => side.promptSizes.unknown?.eligible ?? 0);
            if (unread.some(Boolean)) section.append(el("p", `WIRE couldn't read who sent ${unread[0]} baseline and ${unread[1]} selected `
                + `${unread[0] + unread[1] === 1 ? "prompt, so it isn't" : "prompts, so they aren't"} in this table. This is a problem in WIRE, not your data; each card says why.`, "compare-caption"));
            content.append(section);
        }
        if (!readCurrent(started, publication)) return;
        syncOutcomeChoices(value);
        if (!readCurrent(started, publication)) return;
        syncReport(value); resultHeading.hidden = false; resultTitle.textContent = heading;
        output.replaceChildren(content);
        paintedView = presentationKey();
        syncChoices();
    }
    // Keep private context/signature locals out of suspended read continuations.
    async function update() { return updateView(); }
    function updateView() {
        if (accessWithdrawn) return;
        const publication = publicationToken();
        if (!publicationCurrent(publication)) { withdrawAccess(); return; }
        syncReport();
        const outcomeTrigger = doc.getElementById("outcomeFilter-control");
        if (outcomeTrigger && !outcomeObserver) {
            outcomeObserver = new MutationObserver(() => {
                if (shown && outcomeTrigger.getAttribute("aria-expanded") !== "true") syncOutcomeChoices(consumer());
            });
            outcomeObserver.observe(outcomeTrigger, { attributes: true, attributeFilter: ["aria-expanded"] });
        }
        const context = getContext(), active = context.route.view === "analyze" && context.route.compare === "periods";
        shown = active; root.hidden = !active; setup.hidden = !active; toggle.hidden = false;
        toggle.setAttribute("aria-expanded", String(active));
        doc.body.classList.toggle("period-comparing", active);
        if (!active) {
            if (inspected && requestKey) inspectionReturn = { ...inspected, selectedPeriod, trigger: inspectionTrigger };
            completionIntent = null; entryIntent = null;
            generation++; machine?.leave(); requestKey = ""; contextKey = ""; lastRoute = "";
            onPairChange?.(null);
            calendarChoices.close(false);
            additionalOptions.hidden = true;
            return;
        }
        additionalOptions.hidden = false;
        if (!context.isLoading && !context.isStale && !Object.values(periods(context.route)).some(period => period.from || period.to)) {
            navigate({ ...presentation.completeDays(7, context.options.timeContext), bucket: "day", compare: "periods" });
            return;
        }
        const routeKey = JSON.stringify(periods(context.route));
        if (routeKey !== lastRoute) {
            lastRoute = routeKey;
        }
        const preset = activePreset();
        calendarChoices.showRange(preset === "custom" ? "Custom dates" : `Last ${preset} days`);
        calendarChoices.sync();
        if (searchInput.value !== context.search) searchInput.value = context.search;
        const refinedNative = Boolean(context.nativeView?.textSelection || context.nativeView?.groupId);
        dateHint.className = context.options.timeContext.timeZoneFallback || refinedNative ? "context-help-note" : "visually-hidden";
        dateHint.textContent = context.options.timeContext.timeZoneFallback
            ? "Dates use UTC because the browser timezone is unavailable." : "Start and end dates are included.";
        if (refinedNative) dateHint.textContent = (context.options.timeContext.timeZoneFallback ? dateHint.textContent + " " : "")
            + "Only dates change. Search, group and other source filters stay applied.";
        scope.hidden = !context.semanticSearch && !context.search.trim();
        scope.textContent = "The same non-date filters apply to both periods."
            + (context.semanticSearch ? " Search uses matching interactions and individual records across all pages."
                + (context.semanticSearch.withinScenarioIds !== undefined ? " The private phrase filter narrows that selection further." : "")
                : context.search.trim() ? " The private phrase filter also applies to both periods, across all retained interactions." : "");
        const key = signature(context);
        if (completionIntent?.key !== key) completionIntent = null;
        if (completionIntent && !publicationCurrent(completionIntent.publication)) completionIntent = null;
        syncOutcomeChoices(consumer());
        focusEntry(context);
        if (!publicationCurrent(publication)) { withdrawAccess(); return; }
        if (context.isLoading || context.isStale || context.semanticSearch && context.semanticSearch.status !== "ready" || blockedSnapshot === snapshotKey(context)) {
            completionIntent = null;
            generation++; machine?.leave(); contextKey = key; requestKey = "";
            clearResults();
            setStatus(context.semanticSearch && context.semanticSearch.status !== "ready"
                ? context.semanticSearch.status === "pending" ? "Search is finding matches. Wait for it to finish before comparing."
                    : "Search cannot provide a complete current selection. Check Search status before comparing."
                : "The retained view is updating or stale. Read the current stored view before comparing.", "notice"); return;
        }
        if (key === contextKey && requestKey) {
            const value = consumer();
            if (value && paintedView !== presentationKey()) {
                paint(value, generation, acceptedPublication);
                onPairChange?.(acceptedPair());
                if (inspected?.kind === "numbers") inspectBody.replaceChildren(numbersPanel(value,
                    [["baseline", value.periods.baseline, "A"], ["later", value.periods.later, "B"]],
                    readingRoles));
            }
            syncReport(value); syncChoices(); return;
        }
        contextKey = key; requestKey = "";
        const started = ++generation; machine?.leave(); clearResults();
        if (!readCurrent(started, publication)) return;
        if (!Object.values(periods(context.route)).every(period => period.from && period.to)) {
            setStatus("Choose a start and end date for both periods in Custom dates.", "error"); return;
        }
        setStatus("Reading both periods...", "context-help-note comparison-progress");
        output.setAttribute("aria-busy", "true");
        return readComparison(started, publication);
    }
    function beginRead(started, publication) {
        if (!readCurrent(started, publication)) return null;
        const context = getContext();
        if (signature(context) !== contextKey || context.isLoading || context.isStale) return null;
        const input = machine.prepare(context.snapshot, context.options, periods(context.route), context.search, context.route.withinServices?.split(",") ?? [], context.semanticSearch, context.nativeView);
        const token = machine.begin(input, context.snapshot, context.semanticSearch, Boolean(context.search.trim()));
        if (!readCurrent(started, publication)) return null;
        requestKey = contextKey;
        return { token, pending: api("/api/period-comparison", input) };
    }
    async function readComparison(started, publication) {
        try {
            if (!await ready(started, publication)) return;
            const request = beginRead(started, publication);
            if (!request) return;
            const value = await request.pending;
            if (!readCurrent(started, publication)) return;
            const current = getContext();
            if (signature(current) !== requestKey || current.isLoading || current.isStale) return;
            if (!machine.accept(request.token, value) || !readCurrent(started, publication)) return;
            const submitted = completionIntent;
            acceptedPublication = publication;
            paint(value, started, publication);
            if (!readCurrent(started, publication)) return;
            if (inspectionReturn?.key === inspectionKey(value)) {
                selectedPeriod = inspectionReturn.selectedPeriod;
                const trigger = inspectionReturn.trigger?.id ? doc.getElementById(inspectionReturn.trigger.id) ?? inspectionReturn.trigger : inspectionReturn.trigger;
                openInspection(inspectionReturn.kind, trigger, inspectionReturn.narrowing, { focus: false });
            }
            inspectionReturn = null;
            setStatus("Comparison ready.", "visually-hidden");
            onPairChange?.(acceptedPair());
            if (!readCurrent(started, publication)) return;
            onAccepted?.();
            if (!readCurrent(started, publication)) return;
            const orient = submitted && publicationCurrent(submitted.publication) && completionIntent === submitted && submitted.readingIntent === current.readingIntent
                && (doc.activeElement === submitted.trigger || !submitted.trigger.isConnected && doc.activeElement === doc.body);
            completionIntent = null;
            if (orient) {
                const trigger = submitted.side ? output.querySelector(`[data-edit-period="${submitted.side}"]`) : submitted.trigger;
                trigger?.focus({ preventScroll: true });
            }
        } catch (error) {
            if (!readCurrent(started, publication) || signature(getContext()) !== contextKey) return;
            completionIntent = null;
            machine?.leave(); clearResults();
            if (!readCurrent(started, publication)) return;
            setStatus(error.message, "error");
            syncOutcomeChoices();
            if (!readCurrent(started, publication)) return;
            const retry = button("Retry comparison read", () => {
                if (!retry.isConnected || !readCurrent(started, publication)) return;
                requestKey = ""; update();
            });
            output.append(retry);
        } finally {
            if (publicationCurrent(publication) && started === generation) output.removeAttribute("aria-busy");
        }
    }
    function consumer() {
        if (!publicationCurrent(acceptedPublication)) return null;
        const context = getContext();
        const value = shown && !context.isLoading && !context.isStale && blockedSnapshot !== snapshotKey(context)
            && signature(context) === requestKey ? machine?.consumer() ?? null : null;
        return publicationCurrent(acceptedPublication) ? value : null;
    }
    function inspectionKey(value) {
        const context = getContext();
        // A fresh Search receipt may change without changing this authorized scope or its records.
        return JSON.stringify([value.revision, value.assessmentBasis, value.source, value.timeContext, value.options, value.selection,
            Object.values(value.periods).map(side => [side.range, side.rowIds]), value.nativeViewId, value.nativeViewKind,
            context.search, context.route.analysisQuery ?? null]);
    }
    function acceptedPair() {
        const comparison = consumer();
        if (!comparison) return null;
        const scope = machine?.scope();
        return scope && publicationCurrent(acceptedPublication) ? { key: `period:${generation}`, revision: comparison.revision, comparison, scope } : null;
    }
    function recordsTarget(entry) {
        const pair = acceptedPair();
        if (!pair || entry?.key !== pair.key || entry.revision !== pair.revision) return null;
        if (!Object.values(pair.comparison.periods).some(side => side.rowIds.length)) return null;
        if (inspect.hidden || inspected?.kind !== "calls") return { tab: calls, region: inspect };
        const side = selectedPeriod === "later" ? "B" : "A";
        const tab = root.querySelector("#comparisonRecords" + side);
        const region = root.querySelector("#comparison-record-scroll-" + side) || root.querySelector("#comparisonExactRecords" + side);
        return tab?.isConnected && region?.isConnected && publicationCurrent(acceptedPublication) ? { tab, region } : null;
    }
    function showRecords(entry) {
        if (!recordsTarget(entry)) return null;
        openInspection("calls", calls, undefined, { focus: false });
        return recordsTarget(entry);
    }
    function observe(value) {
        if (!publicationCurrent(publicationToken())) { withdrawAccess(); return; }
        const context = getContext();
        if (!value?.basis || JSON.stringify(value.basis) === JSON.stringify(context.snapshot?.assessment?.basis)
            && !(value.pendingCleanup && value.kind !== "artifact-deletion")) return;
        machine?.observe(value); machine?.leave(); generation++; requestKey = ""; blockedSnapshot = snapshotKey(context);
        completionIntent = null; inspectionReturn = null;
        syncReport();
        clearResults();
        setStatus("Retained evidence or its permission changed. Read the current stored Analyze view before comparing again.", "notice");
    }
    function withdrawAccess() {
        usageChoice = {question:"all",threshold:30000};
        if (accessWithdrawn) return;
        resultHeading.querySelector(".chart-download")?.remove();
        accessWithdrawn = true; generation++;
        inspectionReturn = null;
        machine?.leave(); machine = null;
        contextKey = ""; requestKey = ""; blockedSnapshot = null; rosterKey = null;
        if (lastRoute) {
            const dates = JSON.parse(lastRoute);
            for (const side of Object.values(dates)) for (const bound of ["from", "to"])
                if (typeof side[bound] !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(side[bound])) delete side[bound];
            lastRoute = JSON.stringify(dates);
        }
        completionIntent = null; entryIntent = null;
        outcomeObserver?.disconnect(); outcomeObserver = null;
        const clearText = host => {
            const walker = doc.createTreeWalker(host, doc.defaultView.NodeFilter.SHOW_TEXT | doc.defaultView.NodeFilter.SHOW_COMMENT);
            while (walker.nextNode()) walker.currentNode.data = "";
        };
        for (const host of [scope, status, resultTitle, output, inspectBody]) clearText(host);
        callLabel.data = "View calls";
        scope.textContent = ""; scope.hidden = true;
        searchInput.value = ""; searchInput.defaultValue = "";
        calendarChoices.close(false);
        calendarChoices.showRange("");
        for (const editor of Object.values(calendars)) editor.clear();
        const control = doc.getElementById("outcomeFilter"), labels = results.labels(outcomeLayer);
        if (control) {
            for (const option of [...control.options]) {
                const label = labels[option.value];
                clearText(option);
                if (option.hasAttribute("data-count")) option.getAttributeNode("data-count").value = "";
                if (label === undefined) {
                    for (const attribute of [...option.attributes]) attribute.value = "";
                    option.remove(); continue;
                }
                option.textContent = label; option.dataset.optionLabel = label;
                delete option.dataset.count;
            }
            if (control.hasAttribute("data-options-signature")) control.getAttributeNode("data-options-signature").value = "";
            delete control.dataset.optionsSignature;
        }
        setStatus("");
        // Scrub retained node handles as well as removing the mounted subtree.
        for (const node of [...output.querySelectorAll("*"), ...inspectBody.querySelectorAll("*")]) {
            node.replaceChildren();
            for (const attribute of [...node.attributes]) {
                if (node.namespaceURI !== "http://www.w3.org/2000/svg" || !(node.localName === "svg" && ["width", "height", "viewBox"].includes(attribute.name))
                    && !(node.localName === "rect" && ["width", "height", "x", "y", "rx", "ry"].includes(attribute.name))
                    && !(node.localName === "circle" && ["cx", "cy", "r"].includes(attribute.name))
                    && !(node.localName === "ellipse" && ["cx", "cy", "rx", "ry"].includes(attribute.name))
                    && !(["line", "linearGradient"].includes(node.localName) && ["x1", "x2", "y1", "y2"].includes(attribute.name))
                    && !(node.localName === "stop" && attribute.name === "offset")) attribute.value = "";
                node.removeAttributeNode(attribute); attribute.value = "";
            }
        }
        for (const option of [...endpointControl.options]) {
            if (option.value === "") continue;
            clearText(option);
            for (const attribute of [...option.attributes]) {
                attribute.value = "";
                option.removeAttributeNode(attribute);
            }
            option.remove();
        }
        const endpointSignature = endpointControl.getAttributeNode("data-options-signature");
        if (endpointSignature) {
            endpointSignature.value = "";
            endpointControl.removeAttributeNode(endpointSignature);
        }
        endpointControl.value = "";
        shown = false; root.hidden = true; setup.hidden = true;
        toggle.setAttribute("aria-expanded", "false");
        clearResults();
    }
    function resumeAccess() {
        const token = publicationToken();
        if (token == null || typeof api.isCurrent !== "function" || api.isCurrent(token) !== true) return false;
        accessWithdrawn = false;
        return true;
    }
    const workspace = doc.getElementById("workspace");
    if (workspace) new MutationObserver(() => { if (shown) update(); }).observe(workspace, { attributes: true, attributeFilter: ["aria-busy"] });
    return { update, consumer, observe, acceptedPair, recordsTarget, showRecords, closeInspection, stop, withdrawAccess, resumeAccess,
        startUsage(choice) { usageChoice = {question:choice?.question ?? "all",threshold:choice?.threshold ?? 30000}; } };
}

export const periodComparisonStyles = `
.compare-native :is(th,td):not(:first-child){text-align:right;font-variant-numeric:tabular-nums}
.compare-native thead{background:transparent}
.period-comparing #homeView,.period-comparing #activityView,
.period-comparing :is(#periodResult,#periodHint,#periodCoverage),
.period-comparing #viewingContext,.period-comparing #serviceEvidenceSummary,.period-comparing #sessionAnalysis,
.period-comparing #createSessionReport,.period-comparing #reportSelectionBar,
.period-comparing #filters .filter-field:has(#dateFilter),
.period-comparing #filters .filter-field:has(#serviceAssociationFilter),
.period-comparing #dateFields,.period-comparing #filterChips [aria-label^="Remove date filter:"]{display:none!important}
.period-comparing #filterHeading{display:none}
.period-comparing #workspace>:is(.page-heading,#analyzePopulation,#periodComparison,#coverage){width:100%;max-width:none}
.period-comparing #workspace>#analyzePopulation{display:grid;grid-template-columns:minmax(0,1fr) auto;column-gap:12px;padding:20px;container:compare-scope / inline-size}
.period-comparing #periodComparisonSetup,.period-comparing #filters{grid-column:1/-1}
.period-comparing #filters{margin-block:0}
.period-comparing #collectionNotice{grid-column:1;grid-row:3;align-self:center;font-size:.75rem;margin-block:0;padding-block:4px}
.period-comparing #appliedFilters{grid-column:2;grid-row:3;margin-block:0}
.period-comparing #appliedFilters:has(#filterChips:not(:empty)){grid-column:1/-1;grid-row:4}
.period-comparing .page-heading{align-items:center;gap:8px 24px;margin-bottom:16px}
.period-comparing .page-heading>div:first-child{flex-basis:20rem}
.period-comparing #analyzeToolbar{margin:0;container-type:normal}
.period-comparing #coverage{margin-top:20px;border-top:1px solid var(--surface-divider)}
.period-comparing #coverage>summary{min-height:44px;padding-block:12px;font-size:var(--type-control);font-weight:var(--weight-regular);color:var(--muted)}
.period-comparison{margin-block:16px var(--space-lg);min-width:0;container:comparison-results / inline-size}
.period-comparison:has(>#periodComparisonResults:empty){margin:0}
#periodComparisonSetup{min-width:0;container:comparison-setup / inline-size}
.period-comparison-heading{display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:4px 16px;margin-bottom:8px}
.period-comparison-heading h2{margin:0;font-size:var(--type-section)}
.period-comparison-heading button{min-height:44px;max-width:100%;white-space:normal}
.period-comparison-controls{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px 32px;align-items:start;margin:0}
.period-comparison-controls fieldset{position:relative;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));min-width:0;gap:8px 12px;border:0;padding:0;margin:0;align-items:start}
.period-comparison-controls fieldset+fieldset::before{content:"";position:absolute;inset-block:0;inset-inline-start:-16px;border-inline-start:1px solid var(--surface-divider)}
.period-comparison-controls legend{float:left;grid-column:1/-1;font-size:var(--type-body);line-height:var(--leading-ui);font-weight:var(--weight-medium);padding:0;margin:0}
.comparison-preset-field,.comparison-preset-range{grid-column:1/-1}
.period-comparison-controls .comparison-preset-field{gap:0}
.comparison-preset-field .select-control,.comparison-preset-field button{width:100%;min-width:0}
.comparison-preset-field button{min-height:var(--task-field-height)}
.comparison-preset-field .select-trigger::before{inset:0;box-shadow:none}
.comparison-preset-range{margin:0;font-size:var(--type-control);line-height:var(--leading-ui);color:var(--muted);overflow-wrap:anywhere}
.period-comparison-controls label{font-size:var(--type-control);font-weight:var(--weight-regular)}
.period-comparison-controls input{display:block;box-sizing:border-box;min-width:0;width:100%;height:var(--task-field-height);font:var(--type-control)/var(--leading-control) var(--font);padding-block:8px}
.period-comparison-controls>button{grid-column:1/-1;justify-self:end;min-height:44px;white-space:normal;max-width:100%;margin:0}
#periodComparisonSetup .search-label{max-width:32rem}
#periodComparisonSetup .context-help-note{max-width:none;margin:4px 0;font-size:.75rem}
#periodComparisonStatus.error,#periodComparisonStatus.notice{margin:8px 0;overflow-wrap:anywhere}
.period-comparison-scope{overflow-wrap:anywhere}
#periodComparisonResultsTitle{scroll-margin-top:0}
.compare-period-key{display:flex;flex-wrap:wrap;gap:12px 24px;align-items:start}
.compare-period-key p{display:flex;flex-wrap:wrap;align-items:baseline;gap:4px 8px;margin:0;min-width:0;max-width:100%}
.compare-period-key p+p{border-left:1px solid var(--control);padding-left:24px}
.compare-period-name{font:inherit;color:var(--ink)}
.compare-period-key .compare-period-name{font-weight:var(--weight-medium)}
.compare-caption{font-size:.8125rem;line-height:1.5;color:var(--muted);margin:6px 0 0;max-width:none}
.compare-date-qualification,.compare-observation{color:var(--muted)}
.compare-peer-facts{display:flex;flex-wrap:wrap;align-items:baseline;gap:var(--space-sm) var(--space-lg)}
.compare-peer-facts>span{min-width:0;max-width:100%;overflow-wrap:anywhere}
.compare-peer-facts .compare-number{color:var(--ink)}
.compare-timing-coverage{display:flex;flex-wrap:wrap;align-items:baseline;gap:var(--space-xs) var(--space-lg)}
.compare-timing-coverage>.compare-peer-facts{flex:1 1 20rem;min-width:0;margin:0;font:inherit}
.compare-period-key+.compare-caption{margin-top:8px}
.compare-answer-grid{display:grid;grid-template-columns:minmax(0,.9fr) minmax(0,1.1fr);gap:12px 28px;margin:16px 0;padding:20px;background:var(--paper);border-radius:var(--radius)}
.compare-panel{min-width:0;padding:16px;background:var(--paper);border-radius:var(--radius);container:comparison-panel / inline-size}
.compare-answer-grid>.compare-panel{display:grid;grid-template-rows:subgrid;grid-row:span 4;align-items:start;padding:0;background:none;border-radius:0}
.compare-answer-grid>.compare-panel>:is(h3,.compare-findings,.compare-caption,.compare-values-table){margin:0}
.compare-panel h3{font-size:1.125rem;margin:0 0 8px}
.compare-panel h4{font-size:.875rem;margin:0}
.compare-changes{margin-block:var(--space-lg);padding-inline:0}
.compare-period-readings{width:100%;table-layout:fixed;border-collapse:collapse;margin-top:8px;font-size:var(--type-small);font-variant-numeric:tabular-nums}
.compare-period-readings :is(th,td){padding:6px 8px;border-bottom:1px solid var(--surface-divider);font-weight:var(--weight-regular);vertical-align:middle;text-align:center;overflow-wrap:anywhere}
.compare-period-readings tr>:first-child{width:40%;padding-inline-start:0;text-align:start}
.compare-period-readings tr>*+*{border-inline-start:1px solid var(--surface-divider)}
.compare-period-readings thead{color:var(--muted)}
.compare-period-readings th button{--pill-inset:0px;text-align:start}
.compare-changes tbody :is(th,td){vertical-align:top}
.compare-measure-name{display:grid;justify-items:start;gap:var(--space-xs)}
.compare-measure-name>.compare-measure-open{--pill-inset:0px;min-height:var(--pill-height);color:var(--accent)}
.compare-change-value{display:grid;justify-items:center;align-items:center;grid-template-rows:minmax(var(--pill-height),auto);gap:2px}
.compare-change-value .compare-value-detail{color:var(--muted);font-size:var(--type-small)}
.compare-findings{display:flex;flex-wrap:wrap;align-items:baseline;gap:4px 8px;margin:8px 0}
.compare-findings>p{margin:0}
.compare-finding{font-size:1.125rem;line-height:1.5}
.compare-number,.compare-delta{font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
.compare-worse{color:var(--chart-failure)}.compare-better{color:var(--chart-success)}
.compare-outcome-row{min-width:0}
.compare-bar-heading{display:flex;align-items:baseline;flex-wrap:wrap;gap:4px 8px}
.compare-outcome-bar{height:12px;display:flex;background:var(--canvas);border-radius:2px;overflow:hidden;margin-top:6px}
.compare-outcomes[data-result-layer=tool],.compare-evidence[data-result-layer=tool]{--compare-success:var(--tool-positive);--compare-failure:var(--tool-negative);--compare-success-mark:var(--tool-positive-mark);--compare-failure-mark:var(--tool-negative-mark)}
.compare-outcomes[data-result-layer=reported-api],.compare-evidence[data-result-layer=reported-api]{--compare-failure:var(--screen-returned-issue);--compare-failure-mark:var(--outcome-returned-mark)}
.compare-mark-success{background:var(--compare-success-mark,var(--compare-success,var(--chart-success)))}.compare-mark-failure{background:var(--compare-failure-mark,var(--compare-failure,var(--chart-failure)))}
.compare-mark-partial{background:var(--chart-partial)}.compare-mark-unknown{background:var(--chart-unknown)}
.compare-mark-other{background:var(--warning)}.compare-mark-transport{background:var(--danger)}
.compare-values-table,.compare-whole-table{width:100%;table-layout:fixed;border-collapse:collapse;margin:14px 0 0;font-size:.875rem}
.compare-values-table th,.compare-values-table td,.compare-whole-table th,.compare-whole-table td{font:inherit;font-weight:var(--weight-regular);text-align:left;vertical-align:top;padding:8px 10px;border-bottom:1px solid var(--surface-divider);overflow-wrap:normal;font-variant-numeric:tabular-nums}
.compare-values-table tr>:first-child{width:34%;padding-left:0}
.compare-latency .compare-values-table tr>:first-child{width:28%}
.compare-latency .compare-values-table tr>:last-child{width:44%}
.compare-values-table tr>:last-child,.compare-whole-table tr>:last-child{padding-right:0}
.compare-values-table tr>*+*,.compare-whole-table tr>*+*{border-left:1px solid var(--surface-divider)}
.compare-values-table thead th,.compare-whole-table thead th{color:var(--muted);padding-top:0;padding-bottom:8px}
.compare-outcome-values thead th:not(:first-child){vertical-align:bottom}
.compare-values-table p,.compare-whole-table p{font:inherit;margin:0}
.compare-timing-value{display:flex;flex-wrap:wrap;align-items:baseline;gap:4px 12px}
.compare-whole-table p+p{margin-top:4px}
.compare-whole-table tr>:first-child{padding-left:0}
.compare-whole-table{margin-top:8px}
.compare-swatch{width:8px;height:8px;display:inline-block;margin-right:8px}
.compare-scope-note{font-size:.8125rem;line-height:1.5;margin:12px 0 0;padding-left:10px;border-left:2px solid var(--control);color:var(--muted)}
.compare-empty{padding:18px 0;color:var(--muted);font-size:.875rem}
.compare-evidence,.compare-full-timing{margin-top:16px}
.compare-evidence-tabs{display:flex;flex-wrap:wrap;gap:8px 16px;margin-top:6px}
.compare-evidence-tabs button{min-height:44px;max-width:100%;border-radius:0;white-space:normal;text-align:left;overflow-wrap:anywhere}
.compare-evidence-tabs button[aria-selected=true]{box-shadow:inset 0 -2px var(--ink)}
.period-comparison-table{overflow:auto;max-width:100%;max-height:340px;margin:8px 0 0}
.period-comparison-table table{width:100%;border-collapse:collapse;font-size:.875rem;font-variant-numeric:tabular-nums}
.period-comparison-table thead{background:var(--paper)}
.period-comparison-table thead th{font-weight:var(--weight-regular);color:var(--muted);position:sticky;top:0;background:var(--paper);z-index:1}
.period-comparison-table th,.period-comparison-table td{text-align:left;vertical-align:top;border-bottom:1px solid var(--surface-divider);padding:7px 10px;white-space:normal;overflow-wrap:anywhere;font-weight:var(--weight-regular)}
.period-comparison-table tr>:first-child{padding-left:0;width:34%}
.period-comparison-table tr>:nth-child(2){width:30%}
.period-comparison-table tr>:nth-child(3){width:14%}
.period-comparison-table tr>:last-child{padding-right:0}
.period-comparison-table tr>*+*{border-left:1px solid var(--surface-divider)}
.compare-record-identity{display:flex;flex-wrap:wrap;align-items:baseline;gap:4px 12px}
.compare-record-identity>a{flex-shrink:0;max-width:100%}
.compare-record-context{font-size:.8125rem;color:var(--muted);font-weight:var(--weight-regular);min-width:0;max-width:100%}
.compare-record-panel thead{background:var(--canvas)}
.compare-record-failure{color:var(--compare-failure,var(--chart-failure))}.compare-record-transport{color:var(--danger)}.compare-record-success{color:var(--compare-success,var(--chart-success))}
.compare-record-partial{color:var(--warning)}.compare-record-unknown{color:var(--unknown)}
.compare-full-timing{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));column-gap:24px}
.compare-full-timing>h3,.compare-full-timing>.compare-caption{grid-column:1/-1}
.compare-whole-measure{padding:10px 0 0;border-top:1px solid var(--surface-divider);margin-top:12px;min-width:0}
@container comparison-results (max-width:64rem){
 .compare-answer-grid,.compare-full-timing{grid-template-columns:minmax(0,1fr)}
 .compare-answer-grid{row-gap:12px;padding:16px}
 .compare-answer-grid>.compare-panel+.compare-panel{border-top:1px solid var(--surface-divider);padding-top:16px;margin-top:4px}
}
@container comparison-setup (min-width:66rem){
 .period-comparison-controls fieldset{grid-template-columns:minmax(0,1.2fr) repeat(2,minmax(0,1fr))}
 .period-comparison-controls legend{grid-column:1;grid-row:1}
 .comparison-preset-field{grid-column:1;grid-row:2}
 .period-comparison-controls .comparison-date-field{grid-row:1/span 2;grid-template-rows:subgrid;row-gap:inherit;align-self:stretch}
 .comparison-preset-range{grid-column:2/-1;grid-row:2;align-self:center}
}
@container comparison-setup (max-width:44rem){
 .period-comparison-controls{grid-template-columns:minmax(0,1fr);gap:16px}
 .period-comparison-controls fieldset+fieldset{border-top:1px solid var(--surface-divider);padding-top:12px}
 .period-comparison-controls fieldset+fieldset::before{display:none}
}
@container comparison-results (max-width:38rem){
 .compare-period-key{display:block}.compare-period-key p+p{border:0;padding-left:0;margin-top:12px}
}
@container comparison-panel (max-width:27rem){
 .compare-values-table thead{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
 .compare-values-table tbody{display:block}
 .compare-values-table tr{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));grid-template-rows:auto auto auto;border-top:1px solid var(--surface-divider)}
 .compare-values-table tr>:first-child{grid-column:1/-1;border:0;padding:10px 0 0}
 .compare-panel .compare-values-table tr>:is(:first-child,:last-child){width:auto}
 .compare-values-table td{display:grid;grid-template-rows:subgrid;grid-row:2/span 2;padding:8px 0 10px;border-bottom:0;border-left:0}
 .compare-values-table td:nth-child(2){grid-column:1;padding-right:12px}
 .compare-values-table td:last-child{grid-column:2;padding-left:12px;border-left:1px solid var(--control)}
 .compare-values-table td::before{content:attr(data-label);display:block;line-height:1.5;margin-bottom:6px;color:var(--muted)}
 .compare-outcome-values thead{display:block;position:static;width:auto;height:auto;overflow:visible;clip-path:none}
 .compare-outcome-values thead tr{grid-template-rows:auto;align-items:end;border:0}
 .compare-outcome-values thead tr>th:first-child{display:none}
 .compare-outcome-values thead th{padding:0 12px 10px 0}
 .compare-outcome-values thead th:last-child{padding:0 0 10px 12px}
}
@container comparison-results (max-width:42rem){
 .period-comparison-table{max-height:420px}.period-comparison-table thead{display:none}
 .period-comparison-table tr{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;border-bottom:1px solid var(--surface-divider);padding:12px 0}
 .period-comparison-table tr>*{display:block;width:auto!important;border:0!important;padding:0}
 .period-comparison-table tr>:first-child,.period-comparison-table tr>:last-child{grid-column:1/-1}
 .period-comparison-table td[data-label]::before{content:attr(data-label);display:block;color:var(--muted)}
}
@media(max-width:600px){
 .period-comparing #workspace>#analyzePopulation{display:block;padding:16px}
 .compare-panel h3{font-size:1.0625rem}
 .compare-period-key{display:block}.compare-period-key p+p{border:0;padding-left:0;margin-top:12px}
 .compare-finding{font-size:1.0625rem}.compare-answer-grid{gap:16px}
}
@container compare-scope (max-width:16rem){.period-comparison-controls fieldset{grid-template-columns:minmax(0,1fr)}}
@media(forced-colors:active){.compare-outcome-bar>span{border:1px solid CanvasText}.compare-evidence-tabs button[aria-selected=true]{border-bottom:2px solid Highlight}}
.period-comparing #workspace>#analyzePopulation{display:block;padding:0;background:none;border:0;box-shadow:none}
.period-comparing #analyzeToolbar{display:none}
.period-comparison{padding:24px 28px;background:var(--report-sheet);border:1px solid var(--rule);border-radius:var(--radius)}
.period-comparison-heading{margin-bottom:12px;align-items:flex-start}
.period-comparison-heading h2{flex:1;min-width:0}
.comparison-chart-controls{display:flex;align-items:center;gap:12px 24px;flex-wrap:wrap;margin-bottom:20px}
.comparison-chart-controls>.select-control{flex:0 1 12rem;min-width:0;max-width:100%}
#comparisonOptionsSlot{margin-inline-start:auto}
.comparison-chart-views{display:flex;gap:4px;flex-wrap:wrap}
.comparison-chart-views button{min-height:44px;padding:8px 12px;border:1px solid transparent}
.comparison-chart-views [aria-pressed=true]{border-color:var(--control);background:var(--report-note)}
.comparison-actions{display:flex;gap:12px;flex-wrap:wrap;align-items:center;border-bottom:1px solid var(--surface-divider);padding-bottom:12px;margin-bottom:16px}
.comparison-actions #createPeriodReport{margin-left:auto}
.comparison-chart{margin-top:24px}
.comparison-chart .compare-panel{background:none;padding:0}
.comparison-chart .compare-full-timing{margin-top:24px}
.compare-inspection{margin-top:24px;padding-top:20px;border-top:1px solid var(--surface-divider)}
.compare-inspection h2{font-size:var(--type-section);margin:12px 0}
.comparison-options{border:0;margin:16px 0 0;padding:16px 0 0;border-top:1px solid var(--surface-divider);display:grid;gap:12px}
.comparison-options>label{display:grid;gap:4px;min-width:0}
.comparison-options legend{font-size:var(--type-section);padding:0}
.comparison-calendar{width:min(54rem,calc(100vw - 32px));max-height:calc(100dvh - 32px);overflow:auto;padding:24px;background:var(--floating-paper,var(--paper));color:var(--ink);border:1px solid var(--rule);border-radius:var(--radius-dialog)}
.comparison-calendar.wire-local-choices[data-single=false]{inline-size:min(48rem,calc(100vw - 24px))}
.comparison-calendar[data-single=true] .period-comparison-controls{display:block}
.comparison-calendar .period-comparison-controls fieldset[hidden]{display:none}
.comparison-calendar[data-single=true] .period-comparison-controls fieldset+fieldset{margin:0;padding:0;border:0}
.comparison-calendar[data-single=true] .period-comparison-controls fieldset+fieldset::before{content:none}
.comparison-calendar .period-comparison-controls fieldset{display:block;margin-bottom:0}
.comparison-calendar .period-comparison-controls legend{float:none;margin-bottom:12px}
.comparison-calendar .report-popover-actions{grid-column:1/-1}
.comparison-chart-mark{font:inherit;color:inherit;background:transparent;border:0;border-radius:2px;padding:0;min-height:44px;cursor:pointer;text-align:left}
.comparison-chart-mark:hover{background:var(--report-note)}
.comparison-chart-mark:focus-visible{outline:2px solid var(--focus);outline-offset:3px}
.compare-outcome-bar{height:44px;overflow:visible;background:none;align-items:center}
.compare-outcome-bar .comparison-chart-mark{position:relative;min-width:0;height:44px;display:flex;align-items:center}
/* Prevent adjacent subpixel segments from claiming the same pointer pixel.
   Leave the keyboard focus outline outside the mark. */
.compare-outcome-bar .comparison-chart-mark:not(:focus-visible){clip-path:inset(0)}
.compare-outcome-paint{width:100%;height:28px;display:block}
.comparison-group{padding:16px 0;border-bottom:1px solid var(--surface-divider)}
.comparison-group>button{display:block;width:100%;margin-top:8px}
.comparison-group-value{display:grid;grid-template-columns:minmax(8rem,1fr) minmax(0,3fr) minmax(3rem,auto);align-items:center;gap:16px}
.comparison-group-value>.percentage-value{grid-column:auto}
.comparison-group-track{display:block;height:16px}
.comparison-group-bar{display:block;height:100%;background:var(--chart-mark-high)}
.comparison-group>button:last-child .comparison-group-bar{background:var(--chart-mark-low)}
.comparison-group .compare-value-detail{display:block}
.comparison-timeline-series{margin-top:20px;min-width:0}
.comparison-timeline-bars{display:flex;gap:8px;overflow-x:auto;max-width:100%;padding:8px 4px 12px}
.comparison-timeline-bars>.comparison-chart-mark{flex:1 0 60px;max-width:100px}
.comparison-time-point{display:flex;flex-direction:column;align-items:center;gap:8px;font-variant-numeric:tabular-nums}
.comparison-time-track{display:flex;align-items:flex-end;justify-content:center;height:144px;width:100%}
.comparison-time-bar{display:block;width:24px;background:var(--chart-mark-high)}
.comparison-timeline-series:last-child .comparison-time-bar{background:var(--chart-mark-low)}
.comparison-time-date{font-size:var(--type-caption);white-space:nowrap;color:var(--muted)}
.comparison-preset-option{color:var(--ink)}
.comparison-preset-option[data-preset=completed]>.wire-icon{color:var(--tool-positive)}
.period-comparison .comparison-chart-mark{padding:0;border:0;background:transparent;box-shadow:none;color:var(--ink);border-radius:0}
.period-comparison .comparison-chart-mark:hover{background:var(--report-note)}
.period-comparison .comparison-chart-mark::before{display:none}
.compare-outcome-row{margin-top:24px}
.comparison-outcome-values{margin-top:16px}
.comparison-outcome-values button{font:inherit;width:100%;padding-inline:4px}
.comparison-outcome-values .compare-swatch{display:inline-block;margin-inline-end:8px}
.comparison-outcome-values .percentage-value{justify-content:center;text-align:center;font:inherit}
.compare-outcome-bar .compare-outcome-paint{height:32px}
.comparison-application-results{margin-top:2px}
@container comparison-results (max-width:38rem){
 .comparison-chart-controls{gap:8px;margin-bottom:12px}
 .comparison-actions{gap:4px}
 .comparison-chart-controls>.select-control{flex:1;min-width:0}
 #comparisonOptionsSlot{margin-inline-start:0;flex:none}
 .comparison-chart-views{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));width:100%}
 .comparison-chart-views button{padding-inline:6px;white-space:normal}
 .comparison-group-value{grid-template-columns:minmax(6rem,1fr) minmax(0,2fr) auto;gap:8px}
}
@container comparison-results (max-width:24rem){
 .comparison-group-value{grid-template-columns:minmax(0,1fr)}
 .comparison-group-value>.percentage-value{grid-column:1;grid-row:2;justify-content:flex-start;text-align:start}
 .comparison-group-track{grid-row:3}
}
@container comparison-panel (max-width:26rem){
 /* Keep the period pair together. Lift the row name above it and put its change below. */
 .compare-period-readings :is(thead,tbody){display:block}
 .compare-period-readings tr{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));align-items:start;border-bottom:1px solid var(--surface-divider);padding-block:4px}
 .compare-period-readings tr>*{width:auto;border:0;padding-inline:2px}
 .compare-period-readings tr>:first-child{width:auto;grid-column:1/-1}
 .compare-period-readings thead tr>:is(:first-child,:nth-child(4)){position:absolute;width:1px;height:1px;padding:0;overflow:hidden;clip-path:inset(50%)}
 .compare-period-readings tr>:nth-child(3){border-inline-start:1px solid var(--surface-divider)}
 .compare-changes tr>td:last-child{grid-column:1/-1;display:flex;justify-content:center;align-items:baseline;flex-wrap:wrap;gap:4px 8px}
 .compare-changes tr>td:last-child::before{content:attr(data-label);color:var(--muted)}
 .compare-changes td:last-child .compare-change-value{display:contents}
}
@container comparison-results (max-width:18rem){
 .comparison-chart-controls>.select-control{flex:1 0 100%}
 #comparisonOptionsSlot{margin-inline-start:auto}
 .comparison-chart-views{grid-template-columns:repeat(2,minmax(0,1fr))}
}
@media(max-width:600px){
 .period-comparison{padding:18px 16px}
 .period-comparing #workspace>#analyzePopulation{padding:0}
 .comparison-calendar{padding:16px}
 .comparison-calendar .period-comparison-controls{display:block}
 .comparison-calendar fieldset+fieldset{margin-top:20px}
}
.period-comparing #workspace>#analyzePopulation{margin-bottom:0}
.period-comparison{padding:var(--space-md);margin-top:var(--space-sm);background:var(--paper);border-color:var(--surface-edge)}
.period-comparison-heading{align-items:center;margin-bottom:.5rem}
.comparison-chart-controls{justify-content:flex-end;gap:var(--space-xs) var(--space-md);margin:0}
.comparison-chart-controls>.report-period-choices{gap:2px}
.comparison-chart-controls>.select-control{flex:none;max-width:100%}
.comparison-chart-controls #comparisonOptionsSlot{margin-inline-start:0}
.comparison-chart-controls .workspace-command-tools>.select-control{width:auto;max-width:100%;min-width:0;align-self:center}
.comparison-chart-controls #comparisonDates{min-height:max(44px,calc(1lh + 16px));padding-block:8px}
.comparison-chart-views{display:inline-flex;width:auto;gap:2px}
.comparison-chart-views button{min-height:40px}
.comparison-actions{border-bottom:0;border-top:1px solid var(--surface-divider);padding:.5rem 0 0;margin:.75rem 0 0}
.period-comparison{--period-tracks:minmax(0,34fr) repeat(2,minmax(0,22fr)) minmax(0,22fr)}
.compare-period-key,.compare-result-pair{display:grid;grid-template-columns:var(--period-tracks);align-items:start}
.compare-period-key{gap:0;padding-block:.4rem;border-block:1px solid var(--surface-divider);align-items:center}
.compare-period-key>p{display:grid;justify-items:center;align-content:start;gap:0;min-width:0;text-align:center}
.compare-period-key>p:first-of-type,.compare-result-pair>.compare-outcome-row:first-of-type{grid-column:2}
.compare-period-key>p:last-of-type{grid-column:3;border:0;margin:0;padding:0}
.compare-period-key button{max-width:100%;min-height:44px;padding-inline:4px;white-space:normal}
.compare-change-heading{grid-column:4;text-align:center;color:var(--muted)}
.comparison-chart{margin-top:var(--space-md)}
.compare-outcome-readings{display:grid;gap:var(--space-md);align-items:start}
.compare-outcome-readings>.compare-changes{margin:0}
.compare-usage.compare-panel{padding-inline:0;margin-top:var(--space-md);background:none}
.compare-usage table+h3{margin-top:var(--space-lg)}
@container comparison-panel (max-width:26rem){
 .compare-usage colgroup{display:none}
 .compare-usage tr>td:last-child{grid-column:1/-1;color:var(--muted)}
 .compare-usage tr>td:last-child::before{content:attr(data-label) ": "}
}
.compare-changes tbody tr:last-child,.compare-changes tbody tr:last-child>*{border-bottom:0}
.compare-result-pair{align-items:baseline}
.compare-result-pair>.compare-outcome-row{margin:0;padding-inline:.5rem;text-align:center;min-width:0}
.compare-result-pair .compare-bar-heading{justify-content:center}
.compare-outcome-row .compare-outcome-bar{margin-block-start:0}
.compare-outcome-row .compare-outcome-paint{height:12px}
.compare-period-readings tr>:first-child{width:34%}
.compare-period-readings tr>*+*{border-inline-start:0}
.compare-outcome-readings .compare-period-readings thead{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
.compare-outcome-readings .compare-period-readings tbody :is(th,td){padding-block:2px}
.compare-outcome-readings .comparison-outcome-values{margin-top:.5rem}
.compare-no-rate{color:var(--muted)}
.compare-empty-side{color:var(--muted)}
.comparison-outcome-values td>.compare-caption{display:inline-flex;align-items:center;justify-content:center;min-height:44px;margin:0}
.compare-empty{padding:.5rem 0}
@container comparison-results (max-width:26rem){
 .compare-period-key,.compare-result-pair{grid-template-columns:repeat(2,minmax(0,1fr))}
 .compare-period-key>p:first-of-type,.compare-result-pair>.compare-outcome-row:first-of-type{grid-column:1}
 .compare-period-key>p:last-of-type{grid-column:2}
 .compare-result-pair>h3{grid-column:1/-1}
 .compare-change-heading{display:none}
 .compare-outcome-readings .compare-period-readings colgroup{display:none}
 .compare-period-readings tr>:first-child{width:auto}
 .comparison-outcome-values tr>td:last-child{grid-column:1/-1;text-align:center;color:var(--muted);font-size:var(--type-small)}
 .comparison-outcome-values tr>td:last-child:before{content:"Change: "}
 .comparison-outcome-values tr>td:last-child:has(.compare-no-rate){display:none}
}
@container comparison-results (max-width:38rem){
 .comparison-chart-views{max-width:100%;flex-wrap:wrap}
 .comparison-chart-views button{padding-inline:.45rem}
 .comparison-actions #createPeriodReport{margin-inline-start:0}
}
`;
