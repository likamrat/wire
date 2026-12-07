import test from "node:test";
import assert from "node:assert/strict";
import { chromium, expect } from "@playwright/test";
import { startServer } from "../../lib/server.mjs";
import { createExportController } from "../../lib/export.mjs";
import { serviceEvidenceFixture } from "./service-evidence-fixtures.mjs";
import { privateFixture } from "../support/helpers.mjs";

async function ready(page) {
    await page.waitForFunction(() => document.querySelector("#workspace")?.getAttribute("aria-busy") === "false");
    assert.deepEqual(await page.locator("#message:is(.error,.stale):visible").allTextContents(), []);
}

test("Guide separates an undisclosed service from an unclassified path and leads to its actual call", async t => {
    const record = serviceEvidenceFixture();
    const { context } = await privateFixture(t, [record]);
    let runtime, browser;
    // Registered before anything starts, so a failing setup step cannot leave a server or browser running.
    t.after(async () => { await browser?.close(); await runtime?.close(); });
    runtime = await startServer(context, createExportController(context), { port: 0, frontend: "react", collector: { timers: false } });
    browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1350, height: 900 }, reducedMotion: "reduce" });
    await page.goto(runtime.url); await ready(page);
    const article = page.locator("#chartReferenceExplanation");
    await page.locator("#openChartReference").click();
    await page.locator('#chartReferenceTopics button[data-reference-topic="services"]').click();
    await expect(article).toContainText("Recorded path not recognized");
    await expect(article).toContainText("who wrote the prompt");
    await expect(article).toContainText("tool-call count");
    await expect(article).not.toContainText("INVENTED-PRIVATE");
    await page.locator('#chartReferenceTopics button[data-reference-topic="paths"]').click();
    await expect(article).toContainText("Recorded path not recognized");
    await expect(article).toContainText(/open the prompt/i);
    await page.locator("#chartReferenceShowData").click();
    const drilldown = page.waitForResponse(response => response.url().endsWith("/api/snapshot") && response.ok());
    await page.locator("#chartReferenceData").getByText("/{id}/{id}", { exact: true }).click();
    assert.deepEqual((await (await drilldown).json()).analytics.rows.map(row => row.toolCallId), ["service-evidence-call-3"]);
    await expect(page.locator("#activityListSummary")).toContainText("1 matching tool call");
    await page.locator("#activityList .card-glance-when").first().click();
    const call = page.locator('[data-tool-call-id="service-evidence-call-3"]');
    await expect(call).toContainText(/completed/i);
    await expect(call).toContainText("Recorded path not recognized");
    const toggle = call.locator(".reader-call-toggle");
    if (await toggle.getAttribute("aria-expanded") !== "true") await toggle.click();
    await expect(call).toContainText(/\/unsupported\/resource|\/\{id\}\/\{id\}/);
});

test("profile relationship calls show People for the complete service denominator and exact-call reader", { timeout: 30000 }, async t => {
    const source = serviceEvidenceFixture();
    source.toolCalls = ["/me/manager?$select=id", "/users/INVENTED-PERSON/directReports?$top=12"].map((target, index) => ({
        ...source.toolCalls[1], toolCallId: `profile-relationship-${index}`, startEventId: `profile-relationship-start-${index}`,
        mcpServerName: "cc-invented-connector", requestArgs: { entityUrls: [target] }, requestedApiPath: target,
        apiResults: [{ index: 0, statusCode: 200 }],
    }));
    const { context } = await privateFixture(t, [source]);
    let runtime, browser;
    // Registered before anything starts, so a failing setup step cannot leave a server or browser running.
    t.after(async () => { await browser?.close(); await runtime?.close(); });
    runtime = await startServer(context, createExportController(context), { port: 0, collector: { timers: false } });
    browser = await chromium.launch();
    const page = await browser.newPage(), errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.goto(runtime.url + "#analyze"); await ready(page);
    const services = page.locator("section.percentage-card").filter({ has: page.locator('[id$="-services-title"]') });
    await expect(services.getByRole("link", { name: "People: 2 of 2 Work IQ tool calls (100%). View matching records.", exact: true })).toBeVisible();
    await expect(services).not.toContainText("Recorded path not recognized");
    await services.getByRole("link", { name: "People: 2 of 2 Work IQ tool calls (100%). View matching records.", exact: true }).click(); await ready(page);
    await expect(page.locator("#activityList .request-row")).toHaveCount(1);
    await page.locator("#activityList .card-glance-when").click(); await ready(page);
    for (const sourceCall of source.toolCalls) {
        const call = page.locator(`[data-tool-call-id="${sourceCall.toolCallId}"]`);
        const toggle = call.locator(".reader-call-toggle");
        if (await toggle.getAttribute("aria-expanded") !== "true") await toggle.click();
        await expect(call.locator(".reader-call-services")).toContainText("People");
    }
    assert.deepEqual(errors, []);
});

test("Asked Copilot and unknown service evidence separate hosted assistance, an unrecognized path and an absent target", async t => {
    const source = serviceEvidenceFixture();
    const { context } = await privateFixture(t, [source]);
    const runtime = await startServer(context, createExportController(context), { port: 0, collector: { timers: false } });
    t.after(() => runtime.close());
    const browser = await chromium.launch(); t.after(() => browser.close());
    const page = await browser.newPage({ reducedMotion: "reduce" });
    const read = page.waitForResponse(r => r.ok() && r.url().endsWith("/api/snapshot"));
    await page.goto(runtime.url + "?service=Unknown"); await ready(page);
    const unknown = (await (await read).json()).analytics;
    // The target-less question to Copilot is its own category now; Unknown keeps the two calls WIRE can't attribute.
    assert.deepEqual(unknown.rows.map(r => r.toolCallId).sort(), [3,4].map(i => `service-evidence-call-${i}`));
    const asked = page.waitForResponse(r => r.ok() && r.url().endsWith("/api/snapshot"));
    await page.goto(runtime.url + "?service=Copilot"); await ready(page);
    assert.deepEqual((await (await asked).json()).analytics.rows.map(r => r.toolCallId), ["service-evidence-call-0"]);
    const all = page.waitForResponse(r => r.ok() && r.url().endsWith("/api/snapshot"));
    await page.goto(runtime.url + "?services=Unknown,Copilot"); await ready(page);
    const data = (await (await all).json()).analytics;
    assert.deepEqual(data.rows.map(r => r.toolCallId).sort(), [0,3,4].map(i => `service-evidence-call-${i}`));
    const names = ["Asked Copilot", "Recorded path not recognized", "Service target not recorded"];
    const widget = page.locator('[data-percentage-card="services"]');
    for (const [i, name] of names.entries()) {
        const row = widget.locator(".percentage-legend-row").filter({ hasText: name });
        await expect(row.locator(".percentage-value")).toHaveText("33.3% (1)");
        await row.locator(".percentage-label").press("Enter");
        const target = page.locator("#activityList .widget-record");
        const id = source.toolCalls[[0,3,4][i]].toolCallId;
        await expect(target).toHaveAttribute("data-action-id", data.rows.find(r => r.toolCallId === id).id);
        await target.getByRole("link").press("Enter");
        await expect(page.locator("#selectedCall")).toHaveAttribute("data-tool-call-id", id);
        await page.goBack(); await expect(target).toBeVisible();
        await page.goBack(); await expect(row).toBeVisible();
    }
    await expect(widget).not.toContainText(/INVENTED-PRIVATE|Invented question|\/unsupported\/resource/);
});
