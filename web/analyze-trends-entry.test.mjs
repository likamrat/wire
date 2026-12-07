import test from "node:test";
import assert from "node:assert/strict";
import { createAnalyzeTrendsEntry } from "./analyze-trends-entry.mjs";
import { time } from "../lib/time.mjs";
import { promptAuthorship } from "../lib/prompt-authorship.mjs";
import { serviceCategories } from "../lib/service-categories.mjs";
import { createRecordedResults } from "./recorded-results.mjs";

const { project } = createAnalyzeTrendsEntry({ time, results: createRecordedResults(), authorship: promptAuthorship, categories: serviceCategories });
const ctx = { scope: { timeContext: { timeZone: "America/Toronto", locale: "en-CA" }, layer: "tool", bucket: "day",
    filters: { scope: "all", from: "2026-10-12", to: "2026-11-12" } }, revision: 12, route: {}, supportedTools: new Set(["workiq-fetch"]) };

test("prior collection stays selected; unsupported scopes need specific consent without echoing private values", () => {
    const result = project("rhythm", { ...ctx, hasSearch: true, otherSources: true,
        route: { chart: "endpoint", search: "private-search" },
        scope: { ...ctx.scope, bucket: "week", filters: { ...ctx.scope.filters, scope: "legacy", tools: ["private-tool"],
            sources: ["private-source"], endpoints: ["private-path"], projectIds: ["private-project"], sourceSessionIds: ["private-session"] } } });
    const text = result.changes.join("\n");
    for (const phrase of ["Other sources", "Search matches", "project", "chat or recorder source", "path or operation", "selected tool is unavailable", "one count per calendar day"]) assert.ok(text.includes(phrase), phrase);
    assert.doesNotMatch(JSON.stringify(result), /private-/);
    assert.deepEqual(result.entry.filters, {collection:"legacy"}); assert.equal(result.entry.period, "custom");
    assert.deepEqual(result.entry.range, { from: "2026-10-12", to: "2026-11-12" });
    assert.deepEqual(result.entry.timeContext, ctx.scope.timeContext);
});
test("service refinement is carried only for compatible involvement; unknown, union and context-only semantics stay explicit", () => {
    const basis = { ...ctx, route: { withinServices: "Mail" } };
    const exact = project("services", basis);
    assert.deepEqual(exact.changes, []); assert.deepEqual(exact.entry.filters, { service: "Mail" });
    assert.equal(exact.entry.series, "Mail");
    for (const selection of [["Unknown"], ["Calendar", "Mail"], ["Multiple workloads"]]) {
        const value = project("services", { ...ctx, scope: { ...ctx.scope, filters: { ...ctx.scope.filters, services: selection } } });
        assert.deepEqual(value.entry.filters, {}); assert.match(value.changes.join(" "), /all services/);
    }
    const missing = project("services", { ...ctx, scope: { ...ctx.scope, filters: { ...ctx.scope.filters, services: ["Mail"], includeMissingService: true } } });
    assert.deepEqual(missing.entry.filters, { service: "Mail" }); assert.match(missing.changes.join(" "), /excludes context-only/);
});
test("an Analyze source choice opens Trends with the same sources and no change notice", () => {
    const value = project("rhythm", { ...ctx, scope: { ...ctx.scope, filters: { ...ctx.scope.filters, sources: ["github-copilot"], origins: ["app", "cli-wsl"] } } });
    assert.deepEqual(value.entry.filters, { origins: ["app", "cli-wsl"] });
    assert.deepEqual(value.changes, []);
});test("an Analyze response model opens Trends with the same model", () => {
    const one = project("rhythm", { ...ctx, scope: { ...ctx.scope, filters: { ...ctx.scope.filters, models: ["model-b"] } } });
    assert.deepEqual([one.entry.filters, one.changes], [{ model: "model-b" }, []]);
    const two = project("rhythm", { ...ctx, scope: { ...ctx.scope, filters: { ...ctx.scope.filters, models: ["model-a", "model-b"] } } });
    assert.deepEqual(two.entry.filters, {}); assert.match(two.changes.join(" "), /one response model at a time/);
});