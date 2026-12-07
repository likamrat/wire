import test from "node:test";
import assert from "node:assert/strict";
import { chromium, expect } from "@playwright/test";
import { startServer } from "../../lib/server.mjs";
import { createExportController } from "../../lib/export.mjs";
import { fixture, privateFixture, openAnalyzeFilters, closeAnalyzeFilters, selectActivityOption } from "../support/helpers.mjs";
import { replaceEvidence } from "../../lib/store.mjs";

function records() {
    const items = Array.from({ length: 17 }, (_, i) => {
        const row = fixture("session-request-" + i);
        row.sourceSessionId = "session-a";
        row.sourceSessionName = "Moments access recovery";
        row.project = "One project";
        row.userPrompt.text = "Synthetic request " + i;
        row.userPrompt.sourceTimestamp = new Date(Date.UTC(2026, 8, 30, 12, i)).toISOString();
        row.toolCalls[0].startedAt = row.userPrompt.sourceTimestamp;
        if ([0, 13].includes(i)) {
            row.toolCalls[0].toolSucceeded = false;
            row.toolCalls[0].reportedOutcome = "failed";
            row.toolCalls[0].apiResults = i === 0 ? [{ index: 0, statusCode: 403, errorCode: "AccessDenied" }] : [];
            row.toolCalls.push({ ...structuredClone(row.toolCalls[0]), toolCallId: "worked-" + i, startEventId: "worked-start-" + i, toolSucceeded: true, reportedOutcome: "succeeded", apiResults: [] });
        }
        if (i === 1) { row.toolCalls[0].toolSucceeded = null; row.toolCalls[0].reportedOutcome = "unknown"; row.toolCalls[0].apiResults = []; }
        return row;
    });
    const other = fixture("other-session-request");
    other.sourceSessionId = "session-b";
    other.sourceSessionName = items[0].sourceSessionName;
    other.projectId = null; other.project = null;
    other.toolCalls[0].toolSucceeded = false;
    other.toolCalls[0].reportedOutcome = "failed";
    return [...items, other, { ...structuredClone(items[0]), scenarioId: "legacy-alias", isLegacy: true }];
}

async function ready(page) {
    await page.waitForFunction(() => document.querySelector("#workspace")?.getAttribute("aria-busy") === "false");
}
async function setup(t) {
    const source = records(), { context } = await privateFixture(t, source);
    const errors = [], posts = [];
    let runtime, browser, registered = false;
    // Registered before anything starts, so a failing setup step cannot leave a server or browser running.
    t.after(async () => { await browser?.close(); await runtime?.close(); if (registered) assert.deepEqual(errors, []); });
    runtime = await startServer(context, createExportController(context), { port: 0, collector: { timers: false } });
    browser = await chromium.launch(); const page = await browser.newPage({ viewport: { width: 1200, height: 900 }, timezoneId: "America/Los_Angeles" });
    page.on("pageerror", e => errors.push(e.message));
    page.on("request", r => { if (r.method() === "POST") posts.push(new URL(r.url()).pathname); });
    registered = true;
    await page.goto(runtime.url); await ready(page);
    assert.equal(await page.locator("#collectionForm").isVisible(), false);
    return { page, context, runtime, source, posts };
}

test("choosing only chats WIRE still collects says what it leaves out, and Show them returns to all activity", async t => {
    const { page, context, source, runtime } = await setup(t);
    const roster = [
        { sessionId: "session-a", name: "Moments access recovery", eligible: true, scanned: true },
        // Copilot no longer links this chat to a workspace, so WIRE stopped collecting it; its activity is kept.
        { sessionId: "session-b", name: "Moments access recovery", eligible: false, disposition: "unmapped-workspace-session", scanned: true },
    ];
    await replaceEvidence(context, () => ({ records: source, importCoverage: { dynamic: {}, counts: {}, roster } }));
    await page.goto(runtime.url); await ready(page);
    const note = page.locator("#periodUncounted");
    // All activity is the default and counts the chat WIRE no longer collects.
    await expect(page.locator("#activityCount")).toHaveText("20");
    await expect(note).toBeHidden();
    await selectActivityOption(page, "scopeFilter", "history"); await ready(page); await closeAnalyzeFilters(page);
    await expect(page.locator("#activityCount")).toHaveText("19");
    await expect(note).toHaveText("Not counted: 1 Work IQ tool call in 1 interaction from chats WIRE no longer collects. Show them");
    await note.getByRole("link", { name: "Show them", exact: true }).click(); await ready(page);
    // Both collections add exactly the calls the note named; the early-WIRE copy of a counted call adds none.
    await expect(page.locator("#activityCount")).toHaveText("20");
    await expect(note).toBeHidden();
    await page.goBack(); await ready(page);
    await expect(page.locator("#activityCount")).toHaveText("19");
    await expect(note).toBeVisible();
});

test("same-name chats stay separate through an exact failure filter, mixed reader and Back", async t => {
    const { page, posts } = await setup(t);
    await selectActivityOption(page, "chatFilter", "session-a"); await ready(page);
    await selectActivityOption(page, "outcomeFilter", ["failure"]); await ready(page);
    await closeAnalyzeFilters(page);
    const list = page.locator("#activityList");
    await expect(page.locator("#activityListSummary")).toHaveText("2 interactions · 2 matching tool calls");
    assert.deepEqual((await list.locator(".request-row").evaluateAll(nodes => nodes.map(node => node.dataset.viewKey))).sort(),
        ["request:session-request-0", "request:session-request-13"]);
    const open = list.locator('[data-view-key="request:session-request-0"] .card-glance-open').first();
    await open.focus(); await open.press("Enter");
    await expect(page.locator("#requestContent .reader-call-row")).toHaveCount(2);
    await expect(page.locator("#requestContent")).toContainText("AccessDenied");
    await page.goBack();
    await expect(open).toBeFocused();
    await expect(page.locator("#chatFilter")).toHaveValue("session-a");
    await expect(page.locator("#activityListSummary")).toHaveText("2 interactions · 2 matching tool calls");
    assert.ok(!posts.some(p => ["/api/export", "/api/record", "/api/move", "/api/collection/now"].includes(p)));
});
test("scope, history gaps, code-only and unavailable summaries never manufacture failures", { timeout: 60000 }, async t => {
    const { page, runtime, context, source } = await setup(t);
    const code = { ...fixture("code-only"), sourceSessionId: "code-session", sourceSessionName: "Code-only notes", toolCalls: [], graphActivities: [{
        activityId: "code-site", toolCallId: "shell-code", startEventId: "code-start", sourceSessionId: "code-session", scenarioId: "code-only",
        startedAt: "2026-09-30T12:00:00Z", tool: "shell", method: "GET", evidenceLevel: "code-reference",
        endpoint: { path: "/me/messages", method: "GET", apiVersion: "v1.0", queryShape: [] },
        workload: "Mail", httpStatus: null, statusBasis: "none", requestCount: null, countUnit: "recorded-request-site",
        confidence: "high", synthetic: false, sourceKind: "inline-command", requestBasis: "request-command",
        fallback: { association: "none", precedingWorkIqCallIds: [], causeProven: false }, evidenceRefs: [],
    }] };
    const roster = [
        { sessionId: "session-a", name: "Moments access recovery", projectId: "test-project", project: "One project", projectType: "folder", eligible: true, scanned: true, cursor: { droppedBytes: 100 }, diagnostics: {} },
        { sessionId: "session-b", name: "Moments access recovery", eligible: true, scanned: true },
        { sessionId: "missing-session", name: "Unreadable history", eligible: true, error: "Local error", errorCode: "ENOENT" },
        { sessionId: "code-session", name: "Code-only notes", eligible: true, scanned: true },
    ];
    await replaceEvidence(context, () => ({ records: [...source, code], importCoverage: { dynamic: {}, counts: {}, roster } }));
    await page.goto(runtime.url); await ready(page);
    await page.goto(runtime.url + "#analyze?session=missing-session"); await ready(page);
    await openAnalyzeFilters(page);
    await expect(page.locator(".session-coverage")).toHaveText(/Saved history is unavailable/);
    assert.equal(await page.locator("#sessionAnalysis a.result-link").count(), 0);
    assert.equal(await page.locator("#sessionAnalysis").getByRole("link", { name: "Review collection status", exact: true }).count(), 1);
    await page.goto(runtime.url + "?session=code-session"); await ready(page);
    await openAnalyzeFilters(page);
    await page.getByRole("link", { name: "Inspect Graph code references", exact: true }).click(); await ready(page);
    assert.match(await page.locator("#sessionAnalysis").innerText(), /Execution not observed/);
    assert.equal(await page.locator("#sessionAnalysis a.result-link").count(), 0);
    await page.goto(runtime.url + "?session=session-a"); await ready(page);
    await openAnalyzeFilters(page);
    await expect(page.locator(".session-coverage")).toHaveText(/Partial history/);
    await closeAnalyzeFilters(page);
    // A chat that left this machine stays preserved; archived chats are hidden unless their Settings choice is on.
    roster[0].eligible = false; roster[0].disposition = "nonlocal-not-read";
    await replaceEvidence(context, () => ({ records: [...source, code], importCoverage: { dynamic: {}, counts: {}, roster } }));
    await page.goto(runtime.url + "#analyze?session=session-a"); await ready(page);
    await openAnalyzeFilters(page);
    await expect(page.locator(".session-coverage")).toHaveText(/WIRE no longer collects this chat\. The activity it already collected is kept and counted\./);
    // Its activity is already counted; only the narrower collection offers to add it back.
    await expect(page.getByRole("link", { name: "Include chats WIRE no longer collects", exact: true })).toHaveCount(0);
    await page.goto(runtime.url + "#analyze?session=session-a&scope=history"); await ready(page);
    await openAnalyzeFilters(page);
    assert.equal(await page.locator("#sessionAnalysis a.result-link").count(), 0);
    await page.getByRole("link", { name: "Include chats WIRE no longer collects", exact: true }).click(); await ready(page);
    assert.match(await page.locator("#sessionAnalysis").innerText(), /request groups with 19 Work IQ tool calls/);
    await page.route("**/api/snapshot", async route => {
        const response = await route.fetch(), data = await response.json();
        delete data.sessionAnalysis;
        await route.fulfill({ response, json: data });
    });
    await page.goto(runtime.url + "settings"); await ready(page);
    await page.goto(runtime.url + "#analyze?session=session-a&scope=all"); await ready(page);
    await openAnalyzeFilters(page);
    await expect(page.locator("#sessionAnalysis")).toContainText(/result counts are unavailable/i);
    assert.equal(await page.locator("#sessionAnalysis a.result-link").count(), 0);
});
