import test from "node:test";
import assert from "node:assert/strict";
import { renderPdf } from "../../lib/pdf.mjs";

test("PDF falls back from Playwright's Chromium to Microsoft Edge, and says what's missing when neither starts", async () => {
    const tried = [];
    const chromium = { launch: async options => { tried.push(options.channel ?? "chromium"); throw new Error("Executable doesn't exist"); } };
    await assert.rejects(renderPdf("<!doctype html><p>Report</p>", { chromium }), {
        status: 503,
        message: "PDF needs a browser to draw the pages, and neither Playwright's Chromium nor Microsoft Edge could start on this computer. Install or update Microsoft Edge, or run npx playwright install chromium in the WIRE folder, then prepare the report again. You can also deselect PDF. No files were exported.",
    });
    assert.deepEqual(tried, ["chromium", "msedge"]);
});
