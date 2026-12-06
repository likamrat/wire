import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { chromium, expect } from "@playwright/test";
import { searchFixture, searchRecords } from "../search/live-search-fixture.mjs";
import { createPanelServer } from "../../plugin/com.github.copilot/extensions/wire/panel.mjs";
import { createWireEvidence } from "../../plugin/com.github.copilot/extensions/wire/wire-evidence.mjs";
import { createCurrentView } from "../../plugin/com.github.copilot/extensions/wire/wire-current-view.mjs";
import { createHiddenCards } from "../../plugin/com.github.copilot/extensions/wire/wire-hidden.mjs";

test("a card hidden in the WIRE panel is withheld from the WIRE agent until it's restored", { timeout: 120000 }, async t => {
    const app = await searchFixture(t, { records: searchRecords(2), copilotAccess: true, frontend: "react", reply: false });
    const directory = await mkdtemp(path.join(os.tmpdir(), "wire-hidden-panel-")); t.after(() => rm(directory, { recursive: true, force: true }));
    const hidden = createHiddenCards({ directory });
    const origin = app.runtime.url.replace(/\/$/, "");
    const evidence = createWireEvidence({ findWire: async () => ({ origin }), hiddenCards: () => hidden.current() });
    const current = createCurrentView({ evidence, findWire: async () => ({ origin }), hiddenCards: hidden });
    const views = [];
    const panels = createPanelServer({ status: async () => ({ stage: "ready" }), wireUrl: async () => app.runtime.url,
        onView: (...report) => { views.push(report); current.update(...report); } });
    t.after(() => panels.close());
    const browser = await chromium.launch(); t.after(() => browser.close());
    const copilot = await browser.newPage({ viewport: { width: 1280, height: 1000 }, reducedMotion: "reduce" });
    await copilot.goto(await panels.panelUrl(null, { ready: true }));
    const wire = copilot.frameLocator("#wire");
    const card = wire.locator("#activityList article").filter({ hasText: "The physician treated an injured patient" });
    await expect(card).toBeVisible();
    const record = await card.getAttribute("data-interaction-record");
    await expect.poll(() => views.at(-1)?.[2]?.hidden).toEqual([]);
    const { interactionId } = await evidence.getInteraction({ record });

    // Undo right after Hide reaches the agent too: the card is readable again until it's hidden once more.
    await card.getByRole("button", { name: /^Hide(?: this (?:card|interaction))?$/ }).click();
    await expect.poll(() => views.at(-1)?.[2]?.hidden?.length).toBe(1);
    await wire.locator("#hideUndoToast").getByRole("button", { name: "Undo", exact: true }).click();
    await expect(card).toBeVisible();
    await expect.poll(() => views.at(-1)?.[2]?.hidden).toEqual([]);
    assert.equal((await evidence.getInteraction({ record })).interactionId, interactionId, "undone in WIRE, readable again");
    await card.getByRole("button", { name: /^Hide(?: this (?:card|interaction))?$/ }).click();
    await expect.poll(() => views.at(-1)?.[2]?.hidden?.length).toBe(1);
    assert.match(views.at(-1)[2].hidden[0], /^card-[a-f0-9]{32}$/);
    assert.ok(views.every(([, , extras]) => !/physician/i.test(JSON.stringify(extras))), "the panel reports references, never card text");
    await assert.rejects(evidence.getInteraction({ record }), { code: "interaction_hidden" });
    await assert.rejects(evidence.promptText({ interactionId }), { code: "interaction_hidden" });
    const found = await evidence.search({ query: "physician" });
    assert.doesNotMatch(JSON.stringify(found.matches), /physician/i, "Search leaves the hidden card's text out");
    assert.equal(found.hidden?.some, true, "and says some matches are hidden, not how many");
    assert.equal(createHiddenCards({ directory }).current().refs.size, 1, "a later conversation inherits it");

    // Restore by clearing WIRE's hidden-card storage directly, so this test doesn't depend on the restore control's wording.
    const frame = copilot.frames().find(item => item.url().startsWith(app.runtime.url));
    await frame.evaluate(() => { for (const storage of [localStorage, sessionStorage]) for (const key of Object.keys(storage)) if (key.startsWith("wire.hidden-card.v1.")) storage.removeItem(key); });
    await expect.poll(() => views.at(-1)?.[2]?.hidden).toEqual([]);
    assert.equal((await evidence.getInteraction({ record })).interactionId, interactionId, "restored in WIRE, readable again");
});
