import test from "node:test";
import assert from "node:assert/strict";
import { chromium, expect } from "@playwright/test";
import { startServer } from "../../lib/server.mjs";
import { createExportController } from "../../lib/export.mjs";
import { updateBoardState } from "../../lib/store.mjs";
import { fixture, privateFixture, fulfillFixtureUpdateStatus } from "../support/helpers.mjs";
import { openDatePicker } from "../analyze/analytics-date-picker.mjs";

function records() {
    return Array.from({ length: 12 }, (_, index) => {
        const record = fixture(`conflict-${index}`), day = String(index + 1).padStart(2, "0");
        record.userPrompt = { text: `Find the invented harbor notes for day ${day}.`, status: "full",
            sourceEventId: `conflict-prompt-${index}`, sourceTimestamp: `2026-12-${day}T12:00:00Z`, authorship: { actor: "user", basis: "source-user" } };
        Object.assign(record.toolCalls[0], { startedAt: `2026-12-${day}T12:00:01Z`, completedAt: `2026-12-${day}T12:00:02Z`,
            durationMs: 1000, completionEventId: `conflict-end-${index}` });
        return record;
    });
}

async function setup(t, { conflicts = 0, now = "2026-12-09T18:00:00Z", opens = "Dec 3–9, 2026" } = {}) {
    let cleanup;
    const { context } = await privateFixture({ after: value => { cleanup = value; } }, records());
    const server = await startServer(context, createExportController(context), { port: 0, frontend: "react", collector: { timers: false } });
    const browser = await chromium.launch({ channel: process.env.WIRE_FRONTEND_BROWSER });
    t.after(async () => { try { await browser.close(); await server.close(); } finally { await cleanup(); } });
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, timezoneId: "UTC", reducedMotion: "reduce" });
    const errors = [], reads = [];
    page.on("pageerror", error => errors.push(error.message));
    t.after(() => assert.deepEqual(errors, []));
    let remaining = conflicts;
    await page.route("**/*", async route => {
        if (await fulfillFixtureUpdateStatus(route, new URL(server.url).origin)) return;
        const request = route.request(), url = new URL(request.url());
        if (url.pathname === "/api/trends") {
            const body = request.postDataJSON();
            reads.push(body);
            // Collection keeps retaining activity: the stored revision moves on while the date choice is on its way.
            if (body.from === "2026-12-01" && remaining > 0) { remaining--; await updateBoardState(context, () => {}); }
        }
        return route.continue();
    });
    await page.clock.setFixedTime(new Date(now));
    await page.goto(new URL("/trends?section=charts", server.url).href);
    const view = page.locator("#trendsView");
    await expect(view).toHaveAttribute("aria-busy", "false");
    await expect(page.locator("#trendsPeriod")).toContainText(opens);
    return { page, view, reads };
}

async function chooseDates(page) {
    const panel = await openDatePicker(page, "trends", "Custom dates");
    await panel.getByLabel("Trends from", { exact: true }).fill("2026-12-01");
    await panel.getByLabel("Trends to", { exact: true }).fill("2026-12-09");
    await panel.getByRole("button", { name: "Apply dates", exact: true }).click();
}

test("a date choice that races new stored activity opens the chosen dates on the current activity", { timeout: 60_000 }, async t => {
    const { page, view, reads } = await setup(t, { conflicts: 1 });
    await chooseDates(page);
    await expect(page.locator("#trendsPeriod")).toContainText("Dec 1–9, 2026");
    await expect(view).toHaveAttribute("aria-busy", "false");
    await expect(view.locator(".trends-read-feedback .notice")).toBeHidden();
    const chosen = reads.filter(read => read.from === "2026-12-01");
    assert.equal(chosen.length, 2, "one conflicted read, then one read on the current stored activity");
    assert.ok(chosen[1].expectedRevision > chosen[0].expectedRevision);
});

test("a date choice that keeps conflicting says what failed, which call and what to do", { timeout: 60_000 }, async t => {
    const { page, view } = await setup(t, { conflicts: 10 });
    await chooseDates(page);
    const notice = view.locator(".trends-read-feedback .notice");
    await expect(notice).toHaveText("Trends couldn’t open Dec 1–9, 2026: stored activity kept changing while WIRE read it "
        + "(the Trends read, /api/trends, returned HTTP 409). The chart still shows Dec 3–9, 2026. Choose Read stored activity to try again.");
    await expect(view.getByRole("button", { name: "Read stored activity", exact: true })).toBeVisible();
    await expect(page.locator("#trendsPeriod")).toContainText("Dec 3–9, 2026");
});

test("Trends says which empty dates it skipped when it opens on the latest week with activity", { timeout: 60_000 }, async t => {
    const { page, view } = await setup(t, { now: "2026-12-20T18:00:00Z", opens: "Latest activity · Dec 6–12, 2026" });
    await expect(view.locator(".trends-qualification")).toHaveText("Dec 14–20, 2026 had no Work IQ calls, so Trends shows the latest 7 days with activity, Dec 6–12, 2026.");
});
