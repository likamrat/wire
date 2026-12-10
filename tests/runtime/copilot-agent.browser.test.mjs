import test from "node:test";
import assert from "node:assert/strict";
import { chromium, expect } from "@playwright/test";
import { searchFixture } from "../search/live-search-fixture.mjs";
import { AGENT_COMMANDS } from "../../lib/copilot-agent.mjs";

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

async function open(t, agent, frontend) {
    const app = await searchFixture(t, { frontend, copilotAgent: agent });
    const browser = await chromium.launch(); t.after(() => browser.close());
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, reducedMotion: "reduce" });
    const errors = []; page.on("pageerror", error => errors.push(error.message)); t.after(() => assert.deepEqual(errors, []));
    await page.goto(app.runtime.url);
    return page;
}
const notice = page => page.locator(".copilot-agent-notice");
const hint = page => page.locator("#copilotAgentHint");
const OFFER = "Add the WIRE agent to GitHub Copilot to ask it about your Work IQ activity.";

for (const frontend of ["bundled", "react"]) test(`Add in the notice changes every offer in place: Adding, then Added (${frontend})`, { timeout: 90000 }, async t => {
    const agent = invitedAgent();
    const page = await open(t, agent, frontend);
    await expect(hint(page)).toContainText(OFFER);
    await expect(notice(page).locator("strong")).toHaveText(OFFER);
    await expect(page.locator("#wireToasts > .copilot-agent-notice"), "the offer sits in the update notice's stack").toHaveCount(1);
    await notice(page).getByRole("button", { name: "Add", exact: true }).click();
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
    // Once it's added, only Settings shows it.
    await page.reload();
    await expect(page.locator("#analyzeFigures")).toBeVisible();
    await expect(hint(page)).toBeHidden();
    await expect(notice(page)).toHaveCount(0);
    await page.goto(new URL("/settings", page.url()).href);
    const row = page.locator("#copilotAgentRow");
    await expect(row.getByRole("heading", { name: "WIRE agent for GitHub Copilot" })).toBeVisible();
    await expect(row.locator(".copilot-agent-add")).toHaveText("Added");
    await expect(row).toContainText("Open a new chat in GitHub Copilot and choose WIRE.");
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
    await hint(page).getByRole("button", { name: "Add", exact: true }).click();
    await expect(notice(page).locator(".copilot-agent-add")).toHaveText("Adding");
    agent.finish();
    await expect(notice(page).locator("strong")).toHaveText("WIRE couldn't add the agent to GitHub Copilot.");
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
    await notice(page).getByRole("button", { name: "Add", exact: true }).click();
    await expect.poll(() => agent.adds).toBe(1);
    finish();
    const line = "Added on Windows. Not added in WSL (Ubuntu): Node.js wasn't found.";
    await expect(notice(page).locator("strong")).toHaveText(line);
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
