export async function selectReportFocus(page, preset) {
    const control = page.locator("#reportDeskFocus-control");
    if (!await control.isVisible()) await page.locator("#reportCustomSetup").click();
    if (await control.isDisabled() && await page.locator("#reportDeskFocus").inputValue() === preset) return;
    await control.click();
    await page.locator(`.select-popup [role=option][data-value="${preset}"]`).click();
}

export async function prepareReportPreview(page) {
    if (await page.locator("#reportCustomSetup").isVisible()) await page.locator("#reportCustomSetup").click();
    return page.locator("#prepareReportPreview").click();
}

export async function prepareLandingReport(page, preset) {
    const direct = page.locator(`#reportPreset-${preset}`);
    if (await direct.isVisible()) { await direct.click(); return; }
    await selectReportFocus(page, preset);
    await prepareReportPreview(page);
}

export async function chooseLandingReportDates(page, label) {
    if (await page.locator("#reportPreviewDrawer").isVisible()) await openReportSettings(page);
    await page.locator("#reportDeskDates").click();
    await page.locator("#reportPeriodChoices").getByRole("button", { name: label, exact: true }).click();
}

// The prepared report drawer slides in (200 ms) whenever it opens, including when a resize crosses its modal
// breakpoint. Pointer actions aimed at it mid-slide land beside their target, and inside the script-free report
// frame Playwright cannot pause to retry, so act on the drawer only once it is in place.
export async function reportDrawerSettled(page) {
    await page.waitForFunction(() => (document.querySelector("#reportPreviewDrawer")?.getAnimations({ subtree: true }) ?? [])
        .every(animation => animation.playState !== "running"));
}

export async function openReportSettings(page) {
    if (await page.locator("#reportSettingsDrawer[open]").count()) return;
    // The drawer opens before its preview renders; only then does the report's own Settings link replace the fallback.
    await page.locator("iframe[title='Prepared report']").waitFor({ state: "attached" });
    await reportDrawerSettled(page);
    const mode = page.locator("#preparedReportView");
    if (await mode.count() && await mode.inputValue() === "report")
        await page.frameLocator("iframe[title='Prepared report']").getByRole("link", { name: "Settings", exact: true }).click();
    else await page.locator(".report-settings-fallback").getByRole("button", { name: "Settings", exact: true }).click();
    await page.locator("#reportSettingsDrawer[open]").waitFor();
}

export async function closeReportSettings(page) {
    const panel = page.locator("#reportSettingsDrawer[open]");
    if (!await panel.count()) return;
    await panel.getByRole("button", { name: "Close report settings" }).click();
    await panel.waitFor({ state: "detached" });
}

export async function clickReportOption(page, name) {
    if (await page.locator("#reportPreviewDrawer[open]").count()) await openReportSettings(page);
    await page.getByRole("button", { name, exact: true }).click();
}

export async function viewAllSavedReports(page) {
    await page.locator("#viewAllSavedReports").click();
    // Rows enter one after another; measure them once they've settled.
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await page.waitForFunction(() => [...document.querySelectorAll("#bundleList article")].every(row => !row.getAnimations().length));
}

export async function openReportLibrary(page) {
    if (!await page.locator("#savedReportsPanel").isVisible()) await page.locator("#reportLibraryLink").click();
    if (await page.locator("#viewAllSavedReports").isVisible()) await viewAllSavedReports(page);
}

export async function reportActivityActionGeometry(page) {
    return page.locator("#reportActivityActions").evaluate(root => {
        const box = node => {
            const { x, y, width, height, right, bottom } = node.getBoundingClientRect();
            return { x, y, width, height, right, bottom };
        };
        return { box: box(root), controls: [...root.querySelectorAll("a,button")].filter(node => node.checkVisibility()).map(control => {
            const words = [], walker = document.createTreeWalker(control, NodeFilter.SHOW_TEXT);
            for (let text = walker.nextNode(); text; text = walker.nextNode()) {
                if (text.parentElement.closest('svg,[aria-hidden="true"]')) continue;
                for (const match of text.textContent.matchAll(/\S+/g)) {
                    const range = document.createRange();
                    range.setStart(text, match.index); range.setEnd(text, match.index + match[0].length);
                    const rects = [...range.getClientRects()].filter(rect => rect.width && rect.height).map(rect => ({
                        x: rect.x, y: rect.y, right: rect.right, bottom: rect.bottom,
                    }));
                    if (rects.length) words.push({ word: match[0], rects });
                }
            }
            const parents = [];
            for (let node = control; node && root.contains(node); node = node.parentElement) {
                const style = getComputedStyle(node);
                parents.push({ id: node.id, className: node.className, display: style.display, flex: style.flex, flexWrap: style.flexWrap,
                    minWidth: style.minWidth, overflowWrap: style.overflowWrap, box: box(node) });
            }
            return { label: control.textContent.trim(), fontSize: parseFloat(getComputedStyle(control).fontSize),
                box: box(control), words, parents };
        }) };
    });
}

export async function openReportCreation(page) {
    if (!await page.locator("#reportCreatePanel").isVisible()) {
        if (!await page.locator("#reportCreateLink").isVisible()) await openReportLibrary(page);
        await page.locator("#reportCreateLink").click();
    }
}

export async function selectAnalyzeRequest(page, row) {
    await row.locator(".request-card-open").click();
    await page.getByRole("button", { name: "Add to report", exact: true }).click();
    await page.locator("#closeContextSidebar").click();
    await page.locator("#contextSidebar[open]").waitFor({ state: "hidden" });
}

export async function reportContents(page) {
    await page.waitForFunction(() => !document.querySelector("#contextSidebar").getAnimations().length);
    await openReportCreation(page);
    const reports = page.locator("#reportsView");
    if (await reports.getAttribute("data-report-step") === "1") await page.getByRole("button", { name: "Continue to contents", exact: true }).click();
    else if (await reports.getAttribute("data-report-step") !== "2" || !await page.locator("#contextSidebarBody #reportStage2").isVisible()) await page.getByRole("button", { name: "2. Contents", exact: true }).click();
}

export async function chooseReportScope(page, value) {
    await page.waitForFunction(() => !document.querySelector("#contextSidebar").getAnimations().length);
    await openReportCreation(page);
    if (await page.locator("#contextSidebarBody #reportStage2").isVisible()) await page.getByRole("button", { name: "Back to activity", exact: true }).click();
    else if (await page.locator("#reportsView").getAttribute("data-report-step") !== "1") await page.getByRole("button", { name: "1. Activity", exact: true }).click();
    await page.locator(`[name=reportScope][value=${value}]`).check();
}
