import test from "node:test";
import assert from "node:assert/strict";
import { chromium, expect } from "@playwright/test";
import { startServer } from "../../lib/server.mjs";
import { createExportController } from "../../lib/export.mjs";
import { fixture, privateFixture } from "../support/helpers.mjs";

// Invented records: one interaction with a result Copilot handed over as a file and a failed call, and one saved before WIRE kept these facts.
function records() {
    const kept = fixture("facts-kept"), older = fixture("facts-older");
    const call = kept.toolCalls[0];
    kept.chatSetup = { version: 1, copilotVersion: "1.0.200", reasoningEffort: "high" };
    kept.toolCalls = [
        { ...call, toolCallId: "large", completionEventId: "large-end", completedAt: "2026-09-30T12:00:05.000Z", startedAt: "2026-09-30T12:00:01.000Z",
            copilotFacts: { version: 1, status: "recorded", savedToFile: { originalBytes: 33062 }, largeResultLimitBytes: 20480,
                contextTokenLimit: 200000, contextTokens: 38211 } },
        { ...call, toolCallId: "failed", startEventId: "failed-start", completionEventId: "failed-end", completedAt: "2026-09-30T12:00:09.000Z",
            startedAt: "2026-09-30T12:00:06.000Z", toolSucceeded: false, reportedOutcome: "failed", apiResults: [],
            failureEvidence: { version: 1, reason: "error-code-recorded", code: "InternalServerError", messageStatus: "not-supplied", messageSignal: null },
            copilotFacts: { version: 1, status: "recorded", failure: { category: "server_error", stage: "invoke" } } },
        // Copilot sent this result to a file too; WIRE measured only the text the call put in the chat.
        { ...call, toolCallId: "measured", startEventId: "measured-start", completionEventId: "measured-end", completedAt: "2026-09-30T12:00:12.000Z",
            startedAt: "2026-09-30T12:00:10.000Z", returnedTextBytes: 869, usageContextLinked: true,
            copilotFacts: { version: 1, status: "recorded", savedToFile: { originalBytes: 1354617 }, largeResultLimitBytes: 20480 } },
    ];
    older.toolCalls = [{ ...older.toolCalls[0], completionEventId: "older-end", completedAt: "2026-09-30T12:00:05.000Z" }];
    older.capturedAt = "2026-09-29T12:00:00.000Z";
    return [kept, older];
}

test("the reader shows Copilot's call facts and chat setup in its existing groups, and says when they weren't kept", { timeout: 60000 }, async t => {
    const cleanup = [];
    let runtime, browser;
    t.after(async () => { await browser?.close(); await runtime?.close(); for (const fn of cleanup) await fn(); });
    const { context } = await privateFixture({ after: fn => cleanup.push(fn) }, records());
    runtime = await startServer(context, createExportController(context), { port: 0, collector: { timers: false } });
    browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, reducedMotion: "reduce" });
    const errors = []; page.on("pageerror", error => errors.push(error.message));
    await page.goto(runtime.url);
    await page.locator('#workspace[aria-busy="false"]').waitFor();
    const open = async id => {
        await page.locator(`.request-row[data-view-key="request:${id}"] .card-glance-open`).press("Enter");
        await page.locator("#requestContent [data-tool-call-id]").first().waitFor();
    };
    await expect(page.locator("#activityList")).not.toContainText(/as a file|effort/i);
    await open("facts-kept");
    const reader = page.locator("#requestContent"), large = reader.locator('[data-tool-call-id="large"]'), failed = reader.locator('[data-tool-call-id="failed"]');
    await expect(large.locator(".reader-large-result")).toHaveText(/Result\s*Large \(32 KB\) · the AI got it as a file instead of reading it in the chat/);
    await expect(failed.locator(".reader-large-result")).toHaveCount(0);
    await expect(failed.locator(".reader-failure-kind")).toContainText("· Copilot recorded a server error during the call");
    for (const call of [large, failed]) if (await call.locator(".reader-call-toggle").getAttribute("aria-expanded") !== "true") await call.locator(".reader-call-toggle").click();
    await expect(large.locator(".reader-copilot-details")).toContainText("Copilot puts results over 20 KB in a file instead of in the chat.");
    await expect(large.locator(".reader-copilot-details")).toContainText("19.1% (38,211 of 200,000 tokens) when this call finished");
    await expect(failed.locator(".reader-copilot-details")).toContainText("Server error (server_error), during the call (invoke)");
    await expect(failed.locator(".reader-copilot-details")).toContainText("How full the chat wasNot recorded");
    // The file's original size never reads as the chat's returned text, and a result sent to a file never reads as size unavailable.
    const measured = reader.locator('[data-tool-call-id="measured"]');
    if (await measured.locator(".reader-call-toggle").getAttribute("aria-expanded") !== "true") await measured.locator(".reader-call-toggle").click();
    await expect(large.locator(".technical-detail")).toContainText("Returned textNot measured in the chat; the full result (32 KB) went to a file");
    await expect(measured.locator(".technical-detail")).toContainText("Returned text869 bytes (~217 tokens) in the chat; the full result (1.3 MB) went to a file");
    await expect(failed.locator(".technical-detail")).toContainText("Returned textSize unavailable");
    const usage = reader.locator('[data-reader-section="usage"]');
    const jump = page.locator(".reader-section-jumps").getByRole("button", { name: "Tokens", exact: true });
    await jump.focus(); await jump.press("Enter");
    await expect(usage.locator("h2")).toBeFocused();
    await expect(usage).toContainText("Work IQ calls put 869 bytes (~217 tokens) of text in the chat. Measured for 1 of 3 calls. 2 calls' full results went to a file instead of the chat.");
    await expect(usage.locator(".usage-timeline")).toContainText("869 bytes (~217 tokens) of returned text in the chat; the full result (1.3 MB) went to a file");
    const source = reader.locator('[data-reader-section="source"]');
    await source.getByRole("button", { name: "Source details", exact: true }).click();
    await expect(source.locator(".interaction-model-fact .reader-model-effort")).toHaveText(" · High effort");
    await expect(source).toContainText("Copilot version1.0.200");
    await page.locator("#closeContextSidebar").click();
    await open("facts-older");
    const older = reader.locator('[data-tool-call-id="test-call-facts-older"]');
    await expect(older.locator(".reader-large-result")).toHaveCount(0);
    if (await older.locator(".reader-call-toggle").getAttribute("aria-expanded") !== "true") await older.locator(".reader-call-toggle").click();
    await expect(older.locator(".reader-copilot-details")).toContainText("Not kept: WIRE saved this call before it kept these details.");
    await expect(source.locator(".interaction-model-fact .reader-model-effort")).toHaveText(" · Effort not kept");
    await expect(source).toContainText("Copilot versionNot kept");
    assert.deepEqual(errors, []);
});
