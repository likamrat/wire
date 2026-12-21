import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { chromium, expect } from "@playwright/test";
import { searchFixture } from "../search/live-search-fixture.mjs";
import { AGENT_COMMANDS } from "../../lib/copilot-agent.mjs";

test("crowded failure cards keep one text size and fit their edges in both deck themes", async t => {
    const { renderDeck, loadAssets } = await import("../../plugin/skills/wire-findings-deck/deck/render.mjs");
    const assets = await loadAssets();
    const browser = await chromium.launch({ headless: true }); t.after(() => browser.close());
    const page = await browser.newPage({ viewport: { width: 1600, height: 900 }, offline: true });
    await page.emulateMedia({ media: "print" });
    const days = [6, 5, 4, 1].map((failedCalls, i) => ({ date: `2026-03-0${i + 1}`, failedCalls }));
    const findings = {
        period: { from: days[0].date, to: days.at(-1).date, timeZone: "America/Los_Angeles" }, periodWords: "Last 4 days",
        totals: { calls: 80, succeeded: 64, failed: 16, successPercent: 80 }, failedPhrase: "20% (16 of 80 Work IQ tool calls)",
        interactions: 20, days, after: {}, patterns: [], services: [],
        kinds: [{ label: "Rejected as invalid", kind: "invalid", calls: 16 }],
        failureGroups: days.flatMap(({ failedCalls }, i) => Array.from({ length: failedCalls }, (_, j) => ({
            kind: "invalid", tool: `tool-${j}`, when: `Mar ${i + 1}`, count: 1, codes: [`InvalidExampleParameter${j}`],
            ...(i === 0 && j < 2 && { message: `The path /${j ? "east" : "west"} is unavailable.` }),
        }))),
    };
    for (const theme of ["light", "dark"]) {
        await page.setContent(renderDeck(findings, assets, { theme }).html);
        const cover = page.locator("#slide-1 text.lede");
        await expect(cover).toBeVisible();
        await expect(cover).toHaveText("Last 4 days · Mar 1 to Mar 4, 2026 · Los Angeles time");
        const errors = await page.locator('svg[aria-label^="The bad"] text.tiny').allTextContents();
        expect(errors).toContain("The path /east is unavailable.");
        expect(errors).toContain("The path /west is unavailable.");
        const result = await page.evaluate(async () => {
            await document.fonts.ready;
            const cards = [...document.querySelectorAll('svg[aria-label^="When it went wrong"] text.tiny[data-max]')];
            return { labels: cards.filter(node => node.querySelector("tspan.strong")).length,
                sizes: [...new Set(cards.map(node => getComputedStyle(node).fontSize))],
                overflow: cards.filter(node => node.getBBox().x + node.getBBox().width > Number(node.dataset.max) + 1).map(node => node.textContent) };
        });
        expect(result.labels).toBeGreaterThan(0);
        expect(result.sizes).toEqual(["15.5px"]);
        expect(result.overflow).toEqual([]);
    }
});

// A stand-in for WIRE's runtime side: the agent starts not added, and an Add finishes only when the test says so.
function invitedAgent({ added = false, failure = null } = {}) {
    let state = added, adding = false, result = null, finish;
    return {
        adds: 0,
        async status() {
            return { available: true, added: state, adding, places: [{ id: "local", label: "Windows", added: state }], ...(result && { result }) };
        },
        add() {
            this.adds++; adding = true;
            new Promise(resolve => { finish = resolve; }).then(() => {
                adding = false;
                if (failure) result = { failed: [`Windows: ${failure}`], commands: AGENT_COMMANDS };
                else { state = true; result = { outcomes: [{ id: "local", outcome: "added" }] }; }
            });
            return { adding: true };
        },
        finish: () => finish(),
    };
}

async function open(t, agent, frontend, options = {}) {
    const app = await searchFixture(t, { frontend, copilotAgent: agent });
    const browser = await chromium.launch(); t.after(() => browser.close());
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, reducedMotion: "reduce", ...options });
    const errors = []; page.on("pageerror", error => errors.push(error.message)); t.after(() => assert.deepEqual(errors, []));
    await page.goto(app.runtime.url);
    return page;
}
const notice = page => page.locator(".copilot-agent-notice");
const hint = page => page.locator("#copilotAgentHint");
const OFFER = "Add the WIRE agent to GitHub Copilot to ask it about your Work IQ activity.";

for (const frontend of [undefined, "bundled", "react"]) test(`Add in the notice changes every offer in place: Adding, then Added (${frontend ?? "standalone"})`, { timeout: 90000 }, async t => {
    const agent = invitedAgent();
    const page = await open(t, agent, frontend, frontend === "react"
        ? { viewport: { width: 390, height: 844 }, colorScheme: "dark" }
        : { colorScheme: "light", reducedMotion: "no-preference" });
    await expect(hint(page)).toContainText(OFFER);
    await expect(notice(page).locator("strong")).toHaveText(OFFER);
    await expect(page.locator("#wireToasts > .copilot-agent-notice"), "the offer sits in the update notice's stack").toHaveCount(1);
    await page.clock.install();
    await page.clock.fastForward(10000);
    await notice(page).getByRole("button", { name: "Add", exact: true }).click();
    await page.mouse.move(1, 1);
    await expect.poll(() => agent.adds).toBe(1);
    await page.clock.fastForward(10000);
    for (const where of [notice(page), hint(page)]) {
        const adding = where.locator(".copilot-agent-add");
        await expect(adding).toHaveText("Adding");
        await expect(adding).toBeDisabled();
        await expect(adding).toHaveAttribute("aria-busy", "true");
    }
    agent.finish();
    for (const where of [notice(page), hint(page)]) {
        await expect(where.locator(".copilot-agent-add")).toHaveText("Added");
        await expect(where).toContainText("WIRE agent added to GitHub Copilot.");
        await expect(where).toContainText("Open a new chat in GitHub Copilot and choose WIRE.");
    }
    assert.equal(agent.adds, 1);
    await expect(notice(page)).toBeInViewport({ ratio: 1 });
    const proof = process.env.WIRE_AGENT_PROOFS;
    if (proof) await page.screenshot({ path: path.join(proof, `added-${frontend ?? "standalone"}.png`) });
    await page.clock.fastForward(9000);
    await expect(notice(page), "success clears without a reload or a click").toHaveCount(0);
    await expect(hint(page)).toBeHidden();
    if (proof) await page.screenshot({ path: path.join(proof, `cleared-${frontend ?? "standalone"}.png`) });
    // Once it's added, only Settings shows it.
    await page.reload();
    await expect(page.locator("#analyzeFigures")).toBeVisible();
    await expect(hint(page)).toBeHidden();
    await expect(notice(page)).toHaveCount(0);
    await page.goto(new URL("/settings", page.url()).href);
    const row = page.locator("#copilotAgentRow");
    // Only installed builds expose Settings > General.
    if (frontend) await expect(row.getByRole("heading", { name: "WIRE agent for GitHub Copilot" })).toBeVisible();
    await expect(row.locator(".copilot-agent-add")).toHaveText("Added");
    await expect(row).toContainText("Open a new chat in GitHub Copilot and choose WIRE.");
});

test("the Added notice waits for the pointer and keyboard, even across a status refresh", async t => {
    const agent = invitedAgent();
    const page = await open(t, agent, "react");
    await page.clock.install();
    await hint(page).getByRole("button", { name: "Add", exact: true }).click();
    await expect.poll(() => agent.adds).toBe(1);
    agent.finish();
    await expect(notice(page).locator(".copilot-agent-add")).toHaveText("Added");
    await page.clock.fastForward(6000);
    await notice(page).locator("strong").hover();
    await page.clock.fastForward(10000);
    await expect(notice(page)).toBeVisible();
    await page.locator("#main").focus();
    await page.keyboard.press("Tab");
    const dismiss = notice(page).getByRole("button", { name: "Dismiss" });
    await expect(dismiss).toBeFocused();
    await page.mouse.move(1, 1);
    const refreshed = page.waitForResponse("**/api/copilot-agent/status");
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await refreshed;
    await page.clock.fastForward(10000);
    await expect(dismiss).toBeFocused();
    await page.keyboard.press("Tab");
    await page.clock.fastForward(2000);
    await expect(notice(page)).toBeVisible();
    await page.clock.fastForward(2000);
    await expect(notice(page)).toHaveCount(0);
});

test("a later Add offer cannot be dismissed by the previous success", async t => {
    const agent = invitedAgent();
    const page = await open(t, agent);
    await page.clock.install();
    await hint(page).getByRole("button", { name: "Add", exact: true }).click();
    await expect.poll(() => agent.adds).toBe(1);
    agent.finish();
    await expect(notice(page).locator(".copilot-agent-add")).toHaveText("Added");
    // The agent was removed elsewhere while the tab was away.
    agent.status = invitedAgent().status;
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await expect(notice(page).locator("strong")).toHaveText(OFFER);
    await page.clock.fastForward(10000);
    await expect(notice(page).getByRole("button", { name: "Add", exact: true })).toBeEnabled();
    assert.equal(agent.adds, 1);
});

test("closing the Analyze line hides the notice too, until WIRE is reloaded", { timeout: 60000 }, async t => {
    const page = await open(t, invitedAgent());
    await expect(notice(page)).toBeVisible();
    await hint(page).getByRole("button", { name: "Not now" }).click();
    await expect(hint(page)).toBeHidden();
    await expect(notice(page)).toHaveCount(0);
    await page.goto(new URL("/settings", page.url()).href);
    await expect(page.locator("#copilotAgentRow .copilot-agent-add"), "Settings still offers it").toHaveText("Add");
    await page.goto(new URL("/", page.url()).href);
    await expect(hint(page)).toBeVisible();
    await expect(notice(page)).toBeVisible();
});

test("a failed Add says why and offers the commands, with Try again", { timeout: 60000 }, async t => {
    const agent = invitedAgent({ failure: "WIRE couldn't find the GitHub Copilot CLI (copilot) on this computer." });
    const page = await open(t, agent);
    await page.clock.install();
    await hint(page).getByRole("button", { name: "Add", exact: true }).click();
    await expect(notice(page).locator(".copilot-agent-add")).toHaveText("Adding");
    agent.finish();
    await expect(notice(page).locator("strong")).toHaveText("WIRE couldn't add the agent to GitHub Copilot.");
    await page.clock.fastForward(10000);
    await expect(notice(page)).toContainText("WIRE couldn't find the GitHub Copilot CLI (copilot) on this computer.");
    await expect(notice(page).locator("pre")).toHaveText(AGENT_COMMANDS.join("\n"));
    await expect(notice(page).getByRole("button", { name: "Copy commands" })).toBeVisible();
    await expect(hint(page).locator(".copilot-agent-add")).toHaveText("Try again");
    await expect(hint(page).locator(".copilot-agent-add")).toBeEnabled();
});

for (const frontend of ["bundled", "react"]) test(`an Add that works on Windows but not in WSL says both in one line, and its button retries WSL (${frontend})`, { timeout: 60000 }, async t => {
    const reason = "\"copilot plugin marketplace add likamrat/wire\" failed: /usr/bin/env: ‘node’: No such file or directory";
    let wsl = false, adding = false, result = null, finish;
    const agent = {
        adds: 0,
        async status() {
            const places = [{ id: "local", label: "Windows", added: this.adds > 0 && !adding || this.adds > 1 }, { id: "wsl:Ubuntu", label: "WSL (Ubuntu)", added: wsl }];
            return { available: true, added: places[0].added, adding, places, ...(result && { result }) };
        },
        add() {
            this.adds++; adding = true;
            const retry = this.adds > 1;
            new Promise(resolve => { finish = resolve; }).then(() => {
                adding = false;
                if (retry) { wsl = true; result = { outcomes: [{ id: "wsl:Ubuntu", label: "WSL (Ubuntu)", outcome: "added" }] }; }
                else result = {
                    outcomes: [{ id: "local", label: "Windows", outcome: "added" },
                        { id: "wsl:Ubuntu", label: "WSL (Ubuntu)", outcome: "failed", reason, short: "Node.js wasn't found" }],
                    failed: [`WSL (Ubuntu): ${reason}`], commands: AGENT_COMMANDS,
                };
            });
            return { adding: true };
        },
    };
    const page = await open(t, agent, frontend);
    await page.clock.install();
    await notice(page).getByRole("button", { name: "Add", exact: true }).click();
    await page.mouse.move(1, 1);
    await expect.poll(() => agent.adds).toBe(1);
    finish();
    const line = "Added on Windows. Not added in WSL (Ubuntu): Node.js wasn't found.";
    await expect(notice(page).locator("strong")).toHaveText(line);
    await page.clock.fastForward(10000);
    await expect(notice(page)).toHaveAttribute("data-tone", "partial");
    await expect(notice(page)).not.toContainText("WIRE agent added to GitHub Copilot.");
    await expect(hint(page).locator(".copilot-agent-hint-text")).toHaveText(line);
    for (const where of [notice(page), hint(page)]) await expect(where.locator(".copilot-agent-add")).toHaveText("Try again in WSL (Ubuntu)");
    await hint(page).getByRole("button", { name: "Try again in WSL (Ubuntu)" }).click();
    await expect(notice(page).locator(".copilot-agent-add")).toHaveText("Adding");
    await expect.poll(() => agent.adds).toBe(2);
    finish();
    await expect(notice(page).locator("strong")).toHaveText("WIRE agent added to GitHub Copilot.");
    await expect(notice(page).locator(".copilot-agent-add")).toHaveText("Added");
    assert.equal(agent.adds, 2);
    await notice(page).getByRole("button", { name: "Dismiss" }).press("Enter");
    await expect(notice(page)).toHaveCount(0);
    await expect(hint(page)).toBeHidden();
});

test("without the installed runtime's agent check, WIRE offers nothing", { timeout: 60000 }, async t => {
    const page = await open(t, undefined);
    await expect(page.locator("#analyzeFigures")).toBeVisible();
    await page.waitForTimeout(1500);
    await expect(hint(page)).toBeHidden();
    await expect(notice(page)).toHaveCount(0);
    await page.goto(new URL("/settings", page.url()).href);
    await expect(page.locator("#copilotAgentRow")).toBeHidden();
});
