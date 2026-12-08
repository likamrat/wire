import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { buildActivityAnalytics, buildRequestActivity, getActivityDrilldown } from "../../lib/activity-analytics.mjs";
import { buildReportFacts, assessmentHash } from "../../lib/assessment-read-model.mjs";
import { adaptEvaluationReport, freezeEvaluationFacts } from "../../lib/report-facts.mjs";
import { buildSanitizedBundle } from "../../lib/export.mjs";
import { serviceCategories, createServiceCategories } from "../../lib/service-categories.mjs";
import { classifyWorkload } from "../../lib/graph-history.mjs";
import { executeAction } from "../../lib/server.mjs";
import { loadBoardState, replaceEvidence } from "../../lib/store.mjs";
import { privateFixture, fixture } from "../support/helpers.mjs";
import { serviceEvidenceFixture } from "./service-evidence-fixtures.mjs";
import { normalizeEndpoint } from "../../lib/analytics.mjs";
import { routeShape } from "../../lib/graph.mjs";
import { createRecordedResults } from "../../web/recorded-results.mjs";

test("retained Exchange ID conversion paths identify the operation but not the mailbox item type", () => {
    const record = serviceEvidenceFixture();
    const paths = ["/me/translateExchangeIds", "https://graph.microsoft.com/beta/users/PRIVATE-USER/translateExchangeIds?inputIds=PRIVATE-ITEM",
        "/me/{id}", "/me/unknownAction", "/users/translateExchangeIds", "https://untrusted.invalid/me/translateExchangeIds"];
    record.toolCalls = paths.map((actionUrl, i) => ({ ...record.toolCalls[1], toolCallId: `action-${i}`, startEventId: `event-${i}`,
        tool: "workiq-do_action", requestedApiPath: actionUrl, requestArgs: { actionUrl }, apiResults: [{ index: 0, statusCode: 200 }] }));
    const before = structuredClone(record);
    for (const layer of ["tool", "reported-api"]) {
        const model = buildActivityAnalytics([record], { layer });
        const rows = model.rows;
        assert.deepEqual(rows.slice(0, 2).map(r => r.endpoint.path), ["/me/translateExchangeIds", "/users/{id}/translateExchangeIds"]);
        for (const r of rows.slice(0, 2)) {
            assert.equal(r.workload, "Unknown");
            assert.deepEqual(r.serviceAssociation.services, []);
            assert.equal(r.serviceAssociation.gaps[0].reason, "exchange-item-type");
            assert.match(serviceCategories.attributionReading(r, layer).text, /Exchange item IDs/);
            assert.doesNotMatch(JSON.stringify(r.endpoint), /PRIVATE/);
        }
        assert.deepEqual(rows.slice(2).map(r => r.serviceAssociation.gaps.map(g => g.reason)),
            [["unrecognized-path"], ["unrecognized-path"], [], ["unsupported-target"]]);
    }
    assert.equal(normalizeEndpoint(routeShape("/users/PRIVATE-USER/translateExchangeIds")).path, "/users/{id}/translateExchangeIds");
    const state = { revision: 0, pseudonymKey: "e".repeat(64) };
    const current = buildReportFacts([record], state).facts;
    assert.ok(current.patterns.length && current.patterns.every(entry => entry.pattern.version === 4));
    assert.doesNotMatch(JSON.stringify(current), /PRIVATE-(USER|ITEM)/);
    const downgraded = structuredClone(current);
    for (const { pattern } of downgraded.patterns) Object.assign(pattern, { version: 3, normalizer: "wire-safe-technical-pattern-v3" });
    assert.throws(() => freezeEvaluationFacts(downgraded), /category-definition-mismatch/);
    const historical = buildReportFacts([{ ...record, toolCalls: record.toolCalls.slice(2) }], state).facts;
    const adapted = facts => adaptEvaluationReport(facts, { bundleId: "export-test", snapshotHash: "9".repeat(64), disclosureReviewed: true });
    assert.notEqual(adapted(current).patternVersion, adapted(historical).patternVersion);
    assert.deepEqual(record, before, "Reopening retained calls needs no new collection or evidence rewrite.");
});

test("shared-link downloads and listings name Files without keeping the sharing token, and fence their report pattern", () => {
    const record = serviceEvidenceFixture();
    const paths = ["/shares/u!PRIVATE-LINK/driveItem/content", "https://graph.microsoft.com/v1.0/shares/u!PRIVATE-LINK/driveItem/children?$top=5",
        "/shares/u!PRIVATE-LINK/driveItem/unsupported", "/shares/u!PRIVATE-LINK/root/content"];
    record.toolCalls = paths.map((path, i) => ({ ...record.toolCalls[1], toolCallId: `blob-${i}`, startEventId: `blob-event-${i}`,
        tool: "workiq-fetch_blob", requestedApiPath: path, requestArgs: { path }, apiResults: [] }));
    const rows = buildActivityAnalytics([record]).rows;
    assert.deepEqual(rows.map(r => [r.endpoint.path, r.workload]), [["/shares/{id}/driveItem/content", "Files"],
        ["/shares/{id}/driveItem/children", "Files"], ["/{id}/{id}/{id}/{id}", "Unknown"], ["/{id}/{id}/root/content", "Unknown"]]);
    assert.deepEqual(rows[0].serviceAssociation, { layer: "tool", services: ["Files"], status: "identified", basis: "recorded-target", gaps: [] });
    assert.doesNotMatch(JSON.stringify(rows), /PRIVATE/);
    assert.equal(routeShape(paths[0]).path, "/shares/{withheld}/driveItem/content");
    assert.equal(normalizeEndpoint(routeShape(paths[0])).path, "/shares/{id}/driveItem/content");
    const state = { revision: 0, pseudonymKey: "e".repeat(64) };
    const current = buildReportFacts([record], state).facts;
    assert.ok(current.patterns.length && current.patterns.every(entry => entry.pattern.version === 5));
    assert.doesNotMatch(JSON.stringify(current), /PRIVATE/);
    const downgraded = structuredClone(current);
    for (const { pattern } of downgraded.patterns) Object.assign(pattern, { version: 4, normalizer: "wire-safe-technical-pattern-v4" });
    assert.throws(() => freezeEvaluationFacts(downgraded), /category-definition-mismatch/);
    freezeEvaluationFacts(current);
});

test("People profile relationships share classification across raw, normalized and privacy-projected targets", () => {
    for (const target of [
        "/me/manager?$select=id,displayName", "/v1.0/me/manager/", "/beta/me/directReports?$top=12",
        "https://graph.microsoft.com/v1.0/me/manager/microsoft.graph.user",
        "/me/directReports/PRIVATE-PERSON/manager", "/me/directReports('PRIVATE-PERSON')",
        "/users/PRIVATE-PERSON/manager", "/users('PRIVATE-PERSON')/directReports",
    ]) {
        assert.equal(classifyWorkload(target), "People", target);
        assert.equal(classifyWorkload(normalizeEndpoint(target)), "People", target);
        assert.doesNotMatch(JSON.stringify(normalizeEndpoint(target)), /PRIVATE-PERSON/);
    }
    for (const target of ["/me/manager?$select=id", "/me/directReports/PRIVATE-PERSON/manager",
        "/users/PRIVATE-PERSON/directReports?$top=12"]) {
        assert.equal(classifyWorkload(normalizeEndpoint(routeShape(target))), "People", target);
    }
    assert.equal(normalizeEndpoint("/me/directReports('PRIVATE-PERSON')").path, "/me/directReports/{id}");
    for (const target of ["/unsupported/manager", "/me/management", "/me/directReportsExtra",
        "https://untrusted.invalid/v1.0/me/manager", "https://name:secret@graph.microsoft.com/v1.0/me/manager"]) {
        assert.equal(classifyWorkload(target), "Unknown", target);
    }
    for (const [target, service] of [["/me/manager/messages", "Mail"], ["/me/manager/events", "Calendar"],
        ["/me/directReports/PRIVATE-PERSON/drive/root", "Files"]]) {
        assert.equal(classifyWorkload(target), service, "A downstream service remains more specific than the profile relationship");
    }
});

test("manager and direct-reports calls remain two People calls across summaries, filters and reported results", () => {
    const record = serviceEvidenceFixture();
    record.toolCalls = ["/me/manager?$select=id", "/users/PRIVATE-PERSON/directReports?$top=12"].map((target, index) => ({
        ...record.toolCalls[1], toolCallId: `managed-profile-${index}`, startEventId: `managed-profile-start-${index}`,
        mcpServerName: "cc-invented-connector", requestArgs: { entityUrls: [target] }, requestedApiPath: target,
        apiResults: [{ index: 0, statusCode: 200 }],
    }));
    const before = structuredClone(record), model = buildActivityAnalytics([record]);
    assert.deepEqual(model.rows.map(row => [row.workload, row.outcome]), [["People", "success"], ["People", "success"]]);
    assert.deepEqual(model.rows.map(row => row.serviceAssociation.gaps), [[], []]);
    assert.equal(model.serviceInvolvement.denominator, 2);
    assert.equal(model.serviceInvolvement.missingDetailCount, 0);
    assert.deepEqual(model.serviceInvolvement.groups.map(group => [group.label, group.count, group.sharePercent]), [["People", 2, 100]]);
    assert.equal(buildActivityAnalytics([record], { filters: { services: ["People"] } }).totals.count, 2);
    assert.equal(buildActivityAnalytics([record], { filters: { services: ["Unknown"] } }).totals.count, 0);
    assert.deepEqual(buildRequestActivity([record]).tool.map(row => row.serviceAssociation.services), [["People"], ["People"]]);
    const results = buildActivityAnalytics([record], { layer: "reported-api" });
    assert.deepEqual(results.rows.map(row => [row.workload, row.status, row.outcome]), [["People", 200, "success"], ["People", 200, "success"]]);
    assert.equal(buildActivityAnalytics([record], { layer: "http" }).totals.count, 0);
    assert.deepEqual(record, before, "Read-time classification must not rewrite retained source evidence");
});

test("service filtering retains one canonical call with multiple supported targets", () => {
    const record = serviceEvidenceFixture();
    record.toolCalls = [record.toolCalls[1]];
    record.toolCalls[0].requestArgs.entityUrls.push("/me/messages");
    const all = buildActivityAnalytics([record]);
    assert.equal(all.rows[0].workload, "Multiple workloads");
    for (const services of [["Files"], ["Mail"], ["Files", "Mail"]]) {
        const filtered = buildActivityAnalytics([record], { filters: { services } });
        assert.deepEqual(filtered.rows.map(row => row.id), all.rows.map(row => row.id));
        assert.equal(filtered.totals.count, 1);
    }
});

test("supported associations deduplicate targets and calls while legacy categories stay exclusive", () => {
    const record = serviceEvidenceFixture();
    record.toolCalls = [record.toolCalls[1]];
    record.toolCalls[0].requestArgs.entityUrls.push("/me/messages", "/me/messages");
    const before = structuredClone(record);
    const alias = { ...structuredClone(record), scenarioId: `${record.scenarioId}-copy` };
    const model = buildActivityAnalytics([record, alias]);
    const row = model.rows[0], involvement = model.serviceInvolvement;
    assert.equal(model.exclusions.duplicateRecords, 1);
    assert.deepEqual(row.serviceAssociation.services, ["Mail", "Files"]);
    assert.equal(row.serviceAssociation.status, "identified");
    assert.equal(involvement.definition.id, "wire-service-involvement");
    assert.equal(involvement.definition.version, 1);
    assert.equal(Object.isFrozen(involvement.definition), true);
    assert.equal(involvement.denominator, 1);
    assert.deepEqual(involvement.groups.map(group => [group.label, group.count, group.sharePercent]),
        [["Files", 1, 100], ["Mail", 1, 100]]);
    for (const group of involvement.groups) {
        assert.deepEqual(group.drilldownIds, [row.id]);
        assert.deepEqual(getActivityDrilldown(model, group.id), [row]);
    }
    assert.deepEqual(model.workloadGroups.map(group => [group.label, group.count]), [["Multiple workloads", 1]]);
    assert.equal(buildActivityAnalytics([record], { filters: { workloads: ["Files"] } }).totals.count, 0);
    assert.equal(buildActivityAnalytics([record], { filters: { services: ["Multiple workloads"] } }).totals.count, 1);
    assert.deepEqual(buildRequestActivity([record]).tool[0].serviceAssociation, row.serviceAssociation);
    assert.deepEqual(record, before);
});

test("mixed known, unsupported and unrecognized targets retain precise gaps without invented associations", () => {
    const record = serviceEvidenceFixture();
    record.toolCalls = [record.toolCalls[1]];
    record.toolCalls[0].requestArgs.entityUrls.push("/unsupported/resource", "https://untrusted.invalid/me/messages", null);
    const model = buildActivityAnalytics([record]), row = model.rows[0];
    assert.deepEqual(row.serviceAssociation.services, ["Files"]);
    assert.equal(row.serviceAssociation.status, "partial");
    assert.deepEqual(row.serviceAssociation.gaps.map(gap => gap.reason), ["unrecognized-path", "unsupported-target"]);
    assert.deepEqual(serviceCategories.evidenceGroups(model.rows).map(group => [group.evidence.reason, group.count]),
        [["unrecognized-path", 1]], "legacy reason groups count each row once; the association retains every gap");
    assert.equal(model.serviceInvolvement.missingDetailCount, 1, "gap reasons never inflate missing-call counts");
    assert.equal(buildActivityAnalytics([record], { filters: { services: ["Files"] } }).totals.count, 1);
    assert.equal(buildActivityAnalytics([record], { filters: { services: ["Files"], includeMissingService: true } }).totals.count, 1);
    assert.equal(buildActivityAnalytics([record], { filters: { services: ["Mail"] } }).totals.count, 0);
    assert.match(serviceCategories.explainRows(model.rows), /path was recorded/);
    assert.match(serviceCategories.explainRows(model.rows), /not a supported relative path/);
    assert.doesNotMatch(JSON.stringify(row.serviceAssociation), /untrusted|SHARING-TOKEN/);
    const browser = Function(`return (${createServiceCategories.toString()})()`)();
    assert.deepEqual(browser.associate(row, "tool", classifyWorkload), row.serviceAssociation);
    assert.deepEqual(browser.evidenceGroups(model.rows), serviceCategories.evidenceGroups(model.rows));
    record.toolCalls[0].requestArgs.entityUrls.shift();
    const unknown = buildActivityAnalytics([record]);
    assert.equal(unknown.rows[0].workload, "Unknown");
    assert.equal(unknown.rows[0].serviceAssociation.gaps.length, 2);
    assert.equal(serviceCategories.evidenceGroups(unknown.rows).reduce((sum, group) => sum + group.count, 0), 1);
});

test("missing-service context is explicit, removable, deduplicated and respects other filters", () => {
    const record = serviceEvidenceFixture();
    const strict = buildActivityAnalytics([record], { filters: { services: ["Files"] } });
    assert.deepEqual(strict.rows.map(row => row.toolCallId), ["service-evidence-call-1", "service-evidence-call-2"]);
    const context = buildActivityAnalytics([record], { filters: { services: ["Files"], includeMissingService: true } });
    assert.equal(context.totals.count, 5);
    assert.deepEqual(context.serviceInvolvement.selection, {
        services: ["Files"], includeMissingService: true,
        knownMatchIds: strict.rows.map(row => row.id),
        contextOnlyIds: context.rows.filter(row => !strict.rows.some(match => match.id === row.id)).map(row => row.id),
    });
    assert.equal(context.serviceInvolvement.groups.find(group => group.label === "Files").count, 2);
    assert.equal(context.serviceInvolvement.groups.find(group => group.label === "Files").sharePercent, 40);
    assert.equal(context.rows.some(row => row.tool === "workiq-get_schema"), false, "preparation is not missing-service context");
    assert.equal(buildActivityAnalytics([record], { filters: { services: ["Files"], includeMissingService: false } }).totals.count, 2);
    const failed = buildActivityAnalytics([record], { filters: { services: ["Files"], includeMissingService: true, outcomes: ["failure"] } });
    assert.equal(failed.totals.count, 1);
    assert.equal(failed.resultFacet.totals.count, 5);
    for (const filters of [{ tools: ["workiq-get_schema"] }, { projectIds: ["not-this-project"] },
        { from: "2026-10-02" }, { promptAuthors: ["agent"] }]) {
        assert.equal(buildActivityAnalytics([record], { filters: { ...filters, services: ["Files"], includeMissingService: true } }).totals.count, 0);
    }
    assert.throws(() => buildActivityAnalytics([record], { filters: { includeMissingService: "yes" } }), /includeMissingService must be boolean/);
    assert.equal(buildActivityAnalytics([record], { filters: { includeMissingService: true } }).totals.count, 6);
    assert.deepEqual(buildActivityAnalytics([]).serviceInvolvement.groups, []);
    assert.equal(buildActivityAnalytics([]).serviceInvolvement.denominator, 0);
});

test("preparation and hosted assistance keep actual purpose, outcome and target without downstream claims", () => {
    const record = serviceEvidenceFixture();
    const model = buildActivityAnalytics([record]);
    const schema = model.rows.find(row => row.tool === "workiq-get_schema");
    assert.equal(schema.serviceAssociation.status, "not-applicable");
    assert.deepEqual(schema.serviceAssociation.services, []);
    assert.deepEqual(schema.serviceAssociation.gaps, []);
    assert.match(schema.endpoint.path, /driveItem/);
    assert.equal(schema.outcome, "success");
    const ask = model.rows.find(row => row.tool === "workiq-ask");
    assert.deepEqual(ask.serviceAssociation.services, []);
    assert.equal(ask.serviceAssociation.gaps[0].reason, "hosted-routing");
    assert.equal(model.rows.find(row => row.toolCallId.endsWith("-4")).serviceAssociation.gaps[0].reason, "missing-target");
    record.toolCalls = [{ ...record.toolCalls[0], tool: "workiq-retrieve", requestArgs: { query: "mail files calendar" } }];
    const retrieval = buildActivityAnalytics([record]).rows[0];
    assert.deepEqual(retrieval.serviceAssociation.services, ["Search"]);
    assert.equal(retrieval.serviceAssociation.basis, "tool-purpose");
});

test("requested capability scope cannot change canonical service membership or frozen facts", () => {
    const record = serviceEvidenceFixture();
    record.toolCalls = [{ ...record.toolCalls[0], tool: "workiq-retrieve", requestArgs: {
        query: "Invented query", capabilities: [{ name: "TeamsMessages" }, { name: "Email" }], strategy: "grounding",
    } }];
    const original = structuredClone(record);
    const analytics = buildActivityAnalytics([record]);
    const bytes = JSON.stringify(analytics);
    const facts = () => buildReportFacts([record], { revision: 0, pseudonymKey: "d".repeat(64) },
        { preparedAt: "2026-10-01T12:30:00.000Z" }).facts;
    const frozenBytes = JSON.stringify(facts());
    assert.equal(serviceCategories.requestedSearchScope(record.toolCalls[0]).label, "Requested sources: Teams messages and email");
    assert.equal(JSON.stringify(buildActivityAnalytics([record])), bytes);
    assert.equal(JSON.stringify(facts()), frozenBytes);
    assert.equal(analytics.serviceInvolvement.definition.version, 1);
    assert.deepEqual(analytics.rows[0].serviceAssociation.services, ["Search"]);
    assert.equal(analytics.rows[0].serviceAssociation.basis, "tool-purpose");
    assert.equal(buildActivityAnalytics([record], { filters: { services: ["Search"] } }).totals.count, 1);
    for (const service of ["Teams", "Mail"]) assert.equal(buildActivityAnalytics([record], { filters: { services: [service] } }).totals.count, 0);
    assert.deepEqual(record, original);
    const conflicting = structuredClone(record);
    conflicting.toolCalls[0].requestedApiPath = "/me/drive/root";
    assert.deepEqual(serviceCategories.requestedSearchScope(conflicting.toolCalls[0]), serviceCategories.requestedSearchScope(record.toolCalls[0]));
    assert.deepEqual(buildActivityAnalytics([conflicting]).rows[0].serviceAssociation.services, ["Files"],
        "Requested capability scope neither replaces nor adds to a different recorded target");
});

test("returned results match only their own supported target, never parent multi-target positions or schema arguments", () => {
    const record = serviceEvidenceFixture();
    record.toolCalls = [record.toolCalls[1], record.toolCalls[5]];
    record.toolCalls[0].requestArgs.entityUrls.push("/me/messages");
    record.toolCalls[0].apiResults = [
        { index: 0, statusCode: 200, path: "/me/messages" },
        { index: 1, statusCode: 404, path: "/me/drive/root" },
        { index: 0, statusCode: 200 },
    ];
    record.toolCalls[1].apiResults = [{ index: 0, statusCode: 400 }, { index: 1, statusCode: 200, path: "/me/events" }];
    const all = buildActivityAnalytics([record], { layer: "reported-api" });
    assert.deepEqual(all.rows.map(row => row.serviceAssociation.services), [["Mail"], ["Files"], [], [], ["Calendar"]]);
    assert.equal(all.rows[2].serviceAssociation.gaps[0].reason, "unattributed-result");
    assert.equal(all.rows[3].serviceAssociation.gaps[0].reason, "missing-target");
    for (const [service, index] of [["Mail", 0], ["Files", 1], ["Calendar", 4]]) {
        const model = buildActivityAnalytics([record], { layer: "reported-api", filters: { services: [service] } });
        assert.deepEqual(model.rows.map(row => row.id), [all.rows[index].id]);
        assert.equal(model.apiCoverage.eligibleToolCalls, 1);
        assert.equal(model.apiCoverage.callsWithNumericStatus, 1);
    }
    const context = buildActivityAnalytics([record], { layer: "reported-api", filters: { services: ["Files"], includeMissingService: true } });
    assert.equal(context.totals.count, 3);
    assert.equal(context.apiCoverage.eligibleToolCalls, 2);
    assert.ok(context.apiCoverage.returnedResultUnits >= context.apiCoverage.selectedResultUnits);
    assert.equal(buildActivityAnalytics([record], { layer: "http" }).totals.count, 0);
});

test("a different returned target rules out the single requested target as a fallback for a pathless sibling", async () => {
    const record = serviceEvidenceFixture();
    const call = record.toolCalls[1]; record.toolCalls = [call];
    call.requestArgs.entityUrls = ["/me/messages"];
    call.apiResults = [{ index: 0, statusCode: 200, path: "/me/calendarView" }, { index: 1, statusCode: 403 }];
    const snapshot = buildActivityAnalytics([record], { layer: "reported-api" });
    assert.deepEqual(snapshot.rows.map(r => [r.status, r.endpoint.path, r.serviceAssociation.services]), [
        [200, "/me/calendarView", ["Calendar"]], [403, null, []],
    ]);
    const report = await buildSanitizedBundle([record], "b".repeat(64), { formats: ["json"], promptMode: "none" });
    const facts = JSON.parse(report.files["product-report.json"]).evaluationFacts;
    const patterns = facts.patterns.filter(p => p.pattern.unitKind === "returned-api-entry").map(p => p.pattern.display);
    assert.equal(patterns.length, 2);
    assert.deepEqual(patterns.map(p => p.workload).sort(), ["Calendar", "Unknown"]);
    assert.deepEqual(patterns.flatMap(p => p.endpoints.map(e => e.pathTemplate)), ["/me/calendarView"]);
    // A legacy response with no differing target can still show the requested path as context.
    delete call.apiResults[0].path;
    assert.ok(buildActivityAnalytics([record], { layer: "reported-api" }).rows.every(r => r.endpoint.path === "/me/messages"));
});

test("association enrichment preserves published category-v3 frozen facts and canonical membership bytes", () => {
    const record = serviceEvidenceFixture(), original = structuredClone(record);
    record.toolCalls[1].requestArgs.entityUrls.push("/me/messages");
    const { facts } = buildReportFacts([record], { revision: 0, pseudonymKey: "d".repeat(64) }, { preparedAt: "2026-10-01T12:30:00.000Z" });
    // Category v4 only renames the target-less Copilot question (v6 patterns). Undoing exactly that
    // restores the bytes captured from published 1c60c5a, using only this invented fixture.
    assert.ok(facts.patterns.some(entry => entry.pattern.display.workload === "Copilot"));
    const patterns = facts.patterns.map(({ pattern, memberRefs }) => {
        const { version, normalizer, key, ...structural } = pattern;
        if (structural.display.workload === "Copilot") structural.display = { ...structural.display, workload: "Unknown" };
        return { pattern: { version: 3, normalizer: "wire-safe-technical-pattern-v3", key: assessmentHash(structural), ...structural }, memberRefs };
    });
    const bytes = JSON.stringify({ memberships: facts.memberships, recordedOutcomes: facts.recordedOutcomes, patterns });
    assert.equal(createHash("sha256").update(bytes).digest("hex"), "66274931598155c3e063cf9bb197bd098593452f2d4ea09db5616660c1199c61");
    assert.equal(serviceCategories.definition.version, 4);
    assert.ok(facts.patterns.every(entry => entry.pattern.version === 6));
    record.toolCalls[1].requestArgs.entityUrls.pop();
    assert.deepEqual(record, original);
});

test("normal snapshot and analytics consumers receive matching association scope without rewriting stored facts", async t => {
    const record = serviceEvidenceFixture();
    record.toolCalls[1].requestArgs.entityUrls.push("/me/messages");
    const { context } = await privateFixture(t, [record]);
    const before = JSON.stringify(await loadBoardState(context));
    const strictInput = { filters: { services: ["Files"] } };
    const contextInput = { filters: { services: ["Files"], includeMissingService: true } };
    const strict = await executeAction(context, null, null, "get_snapshot", strictInput);
    const explicitStrict = await executeAction(context, null, null, "get_analytics", { filters: { services: ["Files"], includeMissingService: false } });
    const withContext = await executeAction(context, null, null, "get_snapshot", contextInput);
    const analytics = await executeAction(context, null, null, "get_analytics", contextInput);
    assert.equal(strict.analytics.totals.count, 2);
    assert.deepEqual(explicitStrict, strict.analytics);
    assert.equal(withContext.analytics.totals.count, 5);
    assert.deepEqual(analytics, withContext.analytics);
    assert.deepEqual(withContext.analytics.serviceInvolvement.selection.knownMatchIds, strict.analytics.rows.map(row => row.id));
    assert.deepEqual(withContext.requestActivity.tool.map(row => row.id), buildActivityAnalytics([record]).rows.map(row => row.id));
    assert.deepEqual(withContext.requestActivity.tool.find(row => row.toolCallId.endsWith("-1")).serviceAssociation.services, ["Mail", "Files"]);
    assert.deepEqual(strict.assessment, withContext.assessment);
    assert.deepEqual(strict.exportCatalog, withContext.exportCatalog);
    await assert.rejects(executeAction(context, null, null, "get_snapshot", { filters: { includeMissingService: "true" } }), error => error.status === 400);
    assert.equal(JSON.stringify(await loadBoardState(context)), before);
});

test("a target-less Copilot question is Asked Copilot, and every category reading says what it is and what to do", () => {
    const record = serviceEvidenceFixture(), before = structuredClone(record);
    record.toolCalls.push({ ...structuredClone(record.toolCalls[1]), toolCallId: "service-evidence-mixed", startEventId: "service-evidence-mixed-start",
        requestArgs: { entityUrls: ["/me/messages", "/me/calendarView"] }, apiResults: [] },
    { ...structuredClone(record.toolCalls[1]), toolCallId: "service-evidence-exchange", startEventId: "service-evidence-exchange-start",
        tool: "workiq-do_action", requestArgs: { actionUrl: "/me/translateExchangeIds" }, requestedApiPath: "/me/translateExchangeIds", apiResults: [] });
    const model = buildActivityAnalytics([record]), rows = model.rows;
    const ask = rows.find(row => row.tool === "workiq-ask");
    assert.equal(ask.workload, "Copilot");
    assert.equal(ask.outcome, "success", "reclassification never changes the recorded outcome");
    assert.deepEqual(ask.serviceAssociation.services, [], "Asked Copilot is not a service");
    assert.deepEqual(ask.serviceReading, { category: "Copilot", label: "Asked Copilot", services: [], reason: null,
        description: "Questions handed to Copilot, which picks its own sources and doesn’t report them. No single service applies.", nextStep: "Open the call to read the question Copilot was asked." });
    assert.doesNotMatch(ask.serviceReading.description, /mean the call failed/, "a call's own result is shown beside it");
    assert.match(serviceCategories.describe("Copilot").description, /doesn’t mean the call failed/);
    const mixed = rows.find(row => row.toolCallId === "service-evidence-mixed");
    assert.equal(mixed.workload, "Multiple workloads");
    assert.equal(mixed.serviceReading.label, "Mail and Calendar");
    const exchange = rows.find(row => row.toolCallId === "service-evidence-exchange");
    assert.equal(exchange.workload, "Unknown");
    assert.deepEqual([exchange.serviceReading.label, exchange.serviceReading.reason], ["Exchange ID conversion", "exchange-item-type"]);
    for (const row of rows.filter(row => row.workload === "Unknown")) {
        assert.ok(row.serviceReading.nextStep, `${row.toolCallId} says what to do`);
        assert.notEqual(row.serviceReading.label, "Unknown");
    }
    assert.deepEqual(Object.keys(model.serviceReadings).sort(), [...new Set(rows.map(row => row.workload))].sort());
    assert.match(model.serviceReadings["Multiple workloads"].description, /Mail and Calendar \(1\)/);
    assert.match(model.serviceReadings.Unknown.description, /Exchange ID conversion \(1\)/);
    assert.equal(model.serviceReadings.Copilot.label, "Asked Copilot");
    assert.equal(buildActivityAnalytics([record], { filters: { services: ["Copilot"] } }).totals.count, 1);
    assert.ok(!buildActivityAnalytics([record], { layer: "reported-api" }).rows.some(row => row.workload === "Copilot"),
        "returned API entries never borrow the Copilot label");
    const serialized = Function(`return (${createServiceCategories.toString()})()`)();
    assert.deepEqual(serialized.reading(ask), ask.serviceReading);
    record.toolCalls.splice(-2);
    assert.deepEqual(record, before);
});

test("a category's \"No action needed\" never stands for calls that failed", () => {
    const ok = { workload: "Discovery", outcome: "success" }, failed = { workload: "Discovery", outcome: "failure" };
    assert.match(serviceCategories.groupReading("Discovery", [ok, ok]).nextStep, /^No action needed\./, "where its service is counted, when every call went through");
    assert.equal(serviceCategories.groupReading("Discovery", [ok, failed]).nextStep,
        "Open the failed call to read the recorded error. It prepares a later call, which is counted under its own service.");
    assert.match(serviceCategories.groupReading("Discovery", [failed, failed]).nextStep, /^Open the failed calls to read/);
    assert.match(serviceCategories.reading(failed).nextStep, /^Open the failed call to read the recorded error\./);
    assert.match(serviceCategories.reading(ok).nextStep, /^No action needed\./);
});

test("call results carry plain outcome wording instead of bare result IDs", () => {
    const model = buildActivityAnalytics([serviceEvidenceFixture()]);
    assert.deepEqual(Object.keys(model.outcomeReadings), ["success", "failure", "unknown", "partial", "other", "transport"]);
    assert.equal(model.outcomeReadings.unknown.label, "No result recorded");
    assert.match(model.outcomeReadings.unknown.description, /saved the call but not its result/);
    assert.equal(model.outcomeReadings.other.label, "Other HTTP status");
    assert.ok(Object.values(model.outcomeReadings).every(value => value.label && value.description));
});

test("a failed call's recorded code is what the service returned, never Copilot's generic failure marker", () => {
    const results = createRecordedResults({ screen: true });
    const generic = { version: 1, reason: "error-code-recorded", code: "failure", messageStatus: "text-excluded", messageSignal: null };
    const cases = [
        [{ failureEvidence: { ...generic, diagnostic: { version: 1, source: "completion-error", status: "recorded", code: "InternalError",
            message: "The retrieval request could not be completed. Contact support if the problem persists." } } },
            ["InternalError"], "Recorded error code InternalError."],
        [{ failureEvidence: { ...generic, diagnostic: { version: 1, source: "completion-error", status: "recorded", code: "failure",
            message: "MCP server 'x': McpError: MCP error 1004: Work IQ took too long to respond" } } }, [], "Recorded MCP error 1004."],
        [{ failureEvidence: generic, apiResults: [{ index: 0, statusCode: 403, errorCode: null }, { index: 1, statusCode: 403, errorCode: null }] },
            [], "Recorded a returned entry with HTTP 403."],
        // A returned entry's status is kept when its code is already the call's: a code-only error never hides the status it came with.
        [{ failureEvidence: { ...generic, code: "Forbidden" }, apiResults: [{ index: 0, statusCode: 403, errorCode: "Forbidden" }] },
            ["Forbidden"], "Recorded error code Forbidden; a returned entry with HTTP 403."],
        [{ failureEvidence: { ...generic, messageSignal: "workiq-sign-in-required" } }, [], "Sign-in was required. No error code was recorded."],
        // A message the source sent but WIRE didn't keep is not a missing one.
        [{ failureEvidence: generic }, [], "No error code was recorded. The source sent an error message, but WIRE didn’t keep its text."],
        [{ failureEvidence: { ...generic, messageStatus: "not-supplied", diagnostic: { version: 1, source: "completion-error", status: "not-supplied" } } }, [],
            "No error code was recorded. The source sent no message either; it only marked the call as failed."],
    ];
    for (const [call, codes, summary] of cases) {
        const reading = results.recordedFailure(call);
        assert.deepEqual(reading.codes, codes);
        assert.equal(reading.codeRecorded, codes.length > 0);
        assert.equal(reading.summary, summary);
    }
    assert.equal(results.recordedFailure({ toolSucceeded: true }), null);
    const record = serviceEvidenceFixture();
    Object.assign(record.toolCalls[2], { failureEvidence: cases[0][0].failureEvidence });
    const row = buildActivityAnalytics([record]).rows.find(value => value.toolCallId === record.toolCalls[2].toolCallId);
    assert.equal(row.outcome, "failure");
    assert.deepEqual(row.failureReading.codes, ["InternalError"], "analytics carries the same codes as the card");
    const serialized = Function(`return (${createRecordedResults.toString()})()`)();
    assert.deepEqual(serialized.recordedFailure(cases[0][0]), results.recordedFailure(cases[0][0]));
});

test("snapshot and analytics carry the view-scoped history note Trends shows, ignoring link-only gaps", async t => {
    const record = serviceEvidenceFixture();
    const { context } = await privateFixture(t, [record]);
    const chat = record.sourceSessionId, read = { scanned: true, eligible: true };
    const withRoster = roster => replaceEvidence(context, records => ({ records, importCoverage: { counts: { includedSessions: 1, includedProjects: 1 }, roster } }));
    const read2 = async () => [(await executeAction(context, null, null, "get_snapshot", {})).analytics.historyNote,
        (await executeAction(context, null, null, "get_analytics", {})).historyNote];
    await withRoster([{ ...read, sessionId: chat, diagnostics: { contextEvictions: 3 } }]);
    assert.deepEqual(await read2(), [null, null], "a link-only gap keeps every call, so it can't change these counts");
    await withRoster([{ ...read, sessionId: chat, cursor: { oversizedLines: 1 } }]);
    const [snapshot, analytics] = await read2();
    assert.equal(snapshot.text, "1 of the 1 chat behind these numbers wasn’t fully read, so these counts may be low.");
    assert.deepEqual(analytics, snapshot);
});

test("period comparisons note each period's own chat gaps, and every chat entry says whether its gap can change counts", async t => {
    const { fixture: periodFixture } = { fixture: (await import("../comparison/period-comparison-fixture.mjs")).periodFixture };
    const { buildPeriodComparison } = await import("../../lib/period-comparison.mjs");
    const { state, input } = periodFixture();
    const chats = state.evidence.map(record => record.sourceSessionId);
    state.importCoverage = { ...state.importCoverage, roster: [
        { sessionId: chats[0], eligible: true, scanned: true, cursor: { oversizedLines: 1 } },
        { sessionId: chats[2], eligible: true, scanned: true, diagnostics: { contextEvictions: 4 } }] };
    const compared = buildPeriodComparison(state, input);
    assert.match(compared.periods.baseline.historyNote.text, /^1 of the \d+ chats? behind these numbers wasn’t fully read/);
    assert.equal(compared.periods.later.historyNote, null, "a link-only gap in the later period can't change its counts");
    const narrowed = buildPeriodComparison(state, { ...input, scenarioIds: input.scenarioIds.filter(id => id !== state.evidence[0].scenarioId) });
    assert.equal(narrowed.periods.baseline.historyNote, null, "a chat left out of the selection isn't counted");
    const { context } = await privateFixture(t, [{ ...fixture("gap-a"), sourceSessionId: "chat-a" }, { ...fixture("gap-b"), sourceSessionId: "chat-b" }]);
    await replaceEvidence(context, records => ({ records, importCoverage: { counts: { includedSessions: 2, includedProjects: 1 }, roster: [
        { sessionId: "chat-a", eligible: true, scanned: true, cursor: { oversizedLines: 1 } },
        { sessionId: "chat-b", eligible: true, scanned: true, diagnostics: { contextEvictions: 4 } }] } }));
    const sessions = (await executeAction(context, null, null, "get_snapshot", {})).sessions;
    assert.deepEqual(Object.fromEntries(sessions.map(chat => [chat.sessionId, chat.readGap])), { "chat-a": "partial", "chat-b": null });
});
