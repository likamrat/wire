import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "@playwright/test";
import { createDeckConsent } from "../../plugin/com.github.copilot/extensions/wire/deck-consent.mjs";
import { saveFindingsDeck } from "../../plugin/skills/wire-findings-deck/deck/save.mjs";

test("both requested files show the same coverage, labels and failure counts at presentation size", async t => {
    const folder = await mkdtemp(path.join(os.tmpdir(), "wire-slides-"));
    t.after(() => rm(folder, { recursive: true, force: true }));
    const browser = await chromium.launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ viewport: { width: 1600, height: 900 }, offline: true });
    await page.emulateMedia({ media: "print" });
    const period = { from: "2026-04-01", to: "2026-04-30", timeZone: "America/Los_Angeles" };
    const warning = "1 of the 12 chats behind these numbers wasn’t fully read, so these counts may be low.";
    const pending = "WIRE is still reading 3 chats, so recent activity may not appear yet.";
    const groups = [
        { kind: "access", count: 2, httpStatus: 403, codes: ["Denied"], message: "The library is restricted." },
        { kind: "access", count: 1, httpStatus: 403, codes: ["Denied"], message: "Sharing is disabled." },
        { kind: "timeout", count: 1, message: "MCP error 1004: No response." },
        { kind: "service", count: 2, httpStatus: 503, returnedStatuses: [404], message: "The index is unavailable." },
    ].map((row, i) => ({ tool: "workiq-fetch", operation: "/drives/{id}/items/{id}/content", when: `Apr ${i + 1}`, codes: [], ...row }));
    const evidence = {
        queryPeriod: async ({ from, to }) => from && from !== period.from
            ? { period: { ...period, from, to }, totals: { calls: 200, succeeded: 180, failed: 20 } }
            : { period, unreadChats: `${warning} ${pending} [Collection status](http://127.0.0.1:4242/settings)`, totals: { calls: 100, succeeded: 94, failed: 6 } },
        findFailures: async () => ({ period, groups }),
        evalPatterns: async () => ({ period, patterns: [], byKind: [{ kind: "access", label: "Access refused" },
            { kind: "timeout", label: "Timed out" }, { kind: "service", label: "Service error" }],
            afterProblems: { followUpInRequest: "75% (3 of 4 interactions)", sameCallCompletedLater: "25% (1 of 4 interactions)" } }),
        trendsPeriod: async ({ splitBy }) => splitBy
            ? { period, series: [{ points: groups.map(({ count }, i) => ({ bucket: `2026-04-0${i + 1}`, failed: count })) }] }
            : { period, totals: { interactions: 24 }, measures: { problems: { overall: [{ interactions: 4, eligible: 24 }] } } },
    };
    const consent = createDeckConsent();
    for (const theme of ["light", "dark"]) {
        const result = await consent.save({ said: () => "Make a light and dark deck for the last 30 days with recommendations.",
            turn: () => 1, input: { days: 30, theme, nextSteps: true },
            write: input => saveFindingsDeck(evidence, input, { directory: () => folder, now: () => new Date("2026-04-30T18:00:00Z") }) });
        await page.goto(pathToFileURL(result.file).href);
        assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).colorScheme), theme);
        assert.equal(await page.locator("#slide-1 text.lede").textContent(), "Last 30 days · Apr 1 to Apr 30, 2026 · Los Angeles time");
        const text = async selector => (await page.locator(`${selector} text`).allTextContents()).join(" ").replace(/\s+/g, " ");
        assert.ok((await text("#slide-2")).includes(`${warning} ${pending}`));
        const errors = await text('svg[aria-label^="The bad"]');
        assert.ok(errors.includes("HTTP 403, code Denied 2 calls The library is restricted."));
        assert.ok(errors.includes("HTTP 403, code Denied 1 call Sharing is disabled."));
        assert.ok(errors.includes("HTTP 503, returned entry HTTP 404 2 calls The index is unavailable."));
        assert.ok((await text('svg[aria-label^="What you can do"]')).includes("50% (3 of 6) of the failed calls"));
        const geometry = await page.evaluate(async () => {
            await document.fonts.ready;
            const labels = [...document.querySelectorAll(".slide text")];
            const overflow = labels.filter(node => {
                const { x, y, width, height } = node.getBBox();
                return x < 0 || x + width > Number(node.dataset.max ?? 1600) + 1 || y < 0 || y + height > 900;
            }).map(node => node.textContent);
            const paths = labels.filter(node => node.textContent === "workiq-fetch /drives/{id}/items/{id}/content");
            return { overflow, sizes: paths.map(node => getComputedStyle(node).fontSize) };
        });
        assert.deepEqual(geometry.overflow, []);
        assert.deepEqual(geometry.sizes, Array(4).fill("15.5px"));
    }
});
