import { styles } from "../web/styles.mjs";
import { createWorkspaceState } from "../web/frontend/workspace-state.ts";
import { createChartDownload } from "../web/frontend/chart-png.ts";
import { mountEvidence, createFilterState, createAnalysisSlice } from "../web/client.mjs";
import { createActivityProjection } from "./activity-projection.mjs";
import { createBoardTransport } from "./client-transport.mjs";
import { initializeTheme, palettes } from "../web/theme.mjs";
import { paletteTokens } from "../web/screen-palettes.mjs";
import { galleryStyles } from "../web/palette-gallery.mjs";
import { createReportDraft, createReportSaveIdentity } from "../web/report-draft.mjs";
import { createEvidenceUX } from "../web/ux.mjs";
import { uxIcons, lucideLicense } from "../web/ux-icons.mjs";
import { createOperationIcons } from "../web/operation-icons.mjs";
import { graphEntityCollections } from "./graph-path-vocabulary.mjs";
import { mountThemeControl } from "../web/theme-control.mjs";
import { createTimeContext } from "./time.mjs";
import { createServiceCategories } from "./service-categories.mjs";
import { createDimensionalCharts } from "./dimensional-charts.mjs";
import { dimensionalIcons } from "../web/dimensional-icons.mjs";
import { initializeNavigationPreference, mountSidebarNavigation } from "../web/sidebar-navigation.mjs";
import { createReportScope } from "../web/report-scope.mjs";
import { createInlineMetadata } from "../web/metadata.mjs";
import { createSelectControls } from "../web/select-control.mjs";
import { createControlHelp } from "./control-help.mjs";
import { createRecordedResults } from "../web/recorded-results.mjs";
import { createLiveState } from "../web/live-state.mjs";
import { createDisclosureState } from "../web/disclosure-state.mjs";
import { createReaderSections } from "../web/reader-sections.mjs";
import { createCollectionStatus } from "./collection-status.mjs";
import { createSessionJourney } from "../web/session-journey.mjs";
import { createPagePaths } from "./page-path.mjs";
import { createReportJourney, createPreparedReportFrame } from "../web/report-journey.mjs";
import { createReportExperience, createReportSaveWarning, decoratePreparedReport, reportFileChoices, reportWorkspacePresentation } from "../web/report-experience.mjs";
import { createDateRangeCalendar } from "../web/date-range-calendar.mjs";
import { enhanceReportReading } from "../web/report-reading.mjs";
import { mountSavedReportBrief } from "../web/saved-report-brief.mjs";
import { settingsMarkup, mountCollectionSettings, mountDisplayTimeSettings } from "../web/settings.mjs";
import { receiptKey } from "../web/app-update.mjs";
import { createTextAccess } from "../web/text-access.mjs";
import { createRequestContext } from "../web/request-context.mjs";
import { createCallInvestigation } from "../web/call-investigation.mjs";
import { createPromptAuthorship } from "./prompt-authorship.mjs";
import { createPeriodFlow } from "../web/period-flow.mjs";
import { chatCopy, createChatCopy } from "./chat-copy.mjs";
import { createLocalSearch } from "../web/local-search.mjs";
import { createSettingsNavigation } from "../web/settings-navigation.mjs";
import { createPageDefaults, bindPageDefaults, pageDefaultSpecs } from "../web/page-defaults.mjs";
import { createCardVisibility } from "../web/card-visibility.mjs";
import { createFreshActivity } from "../web/fresh-activity.mjs";
import { createPercentageCharts } from "./percentage-charts.mjs";
import { createUsageReading } from "../web/usage-reading.mjs";
import { modelDisplayName } from "./model-names.mjs";
import { createCopilotFacts } from "../web/copilot-facts.mjs";
import { createFetchPatterns } from "../web/fetch-patterns.mjs";
import { createToolIntentionSetting } from "../web/tool-intention-setting.mjs";
import { renderDailyTokenChart } from "../web/daily-token-chart.mjs";
import { addedSources, firstUsageDays, tokenKinds, usageSummary, usageQuestions, usageThresholds, usageTools } from "./interaction-usage.mjs";
import { mountDashboardLayout } from "../web/dashboard-layout.mjs";
import { homepageRows, mountAnalyzeHomepage } from "../web/analyze-homepage.mjs";
import { createRequestTiming } from "../web/request-timing.mjs";
import { mountRecorderDiagnostics } from "../web/recorder-diagnostics.mjs";
import { createDeletionFlow, mountDeletion } from "../web/deletion-flow.mjs";
import { deletionStyles } from "../web/deletion-styles.mjs";
import { mountRecollection, recollectionMarkup, recollectionStyles, describeRecollection } from "../web/recollection-flow.mjs";
import { PRODUCT_TITLE, FAVICON_PATH, brandMark, brandDarkMark, brandV1Mark, brandV1DarkMark, brandLockup, brandDarkLockup, brandCompactMark, updateMark } from "./branding.mjs";
import { createAssessmentPresentation, createAssessmentWording, assessmentPresentationStyles, createTimingPresentation } from "../web/assessment-presentation.mjs";
import { createAssessmentControls } from "../web/assessment-controls.mjs";
import { mountConsentSetup } from "../web/assessment-control-views.mjs";
import { createAssessmentExperience } from "../web/assessment-experience.mjs";
import { createReportComparison, reportComparisonStyles } from "../web/report-comparison.mjs";
import { createSavedArtifactDeletion } from "../web/saved-artifact-deletion.mjs";
import { createPeriodComparisonState, createPeriodComparisonPresentation, mountPeriodComparison, periodComparisonStyles } from "../web/period-comparison.mjs";
import { mountTrends, trendsStyles } from "../web/trends.mjs";
import { mountTrendsChart } from "../web/trends-chart.mjs";
import { createTrendPairModel, mountTrendPair } from "../web/trends-pair.mjs";
import { createLiveSearchState } from "../web/live-search-state.mjs";
import { createSearchMembership } from "../web/search-membership.mjs";
import { mountLiveSearch, createFrozenReportFrame, liveSearchMarkup, liveSearchStyles, searchHitPresentation } from "../web/live-search.mjs";
import { createSearchWireContract, searchWireContract } from "./search-wire-contract.mjs";
import { createReportIdentity } from "./report-identity.mjs";
import { searchFieldMarkup, searchFieldStyles, createSearchFields } from "../web/search-field.mjs";
import { createReportDraftPicker } from "../web/report-draft-picker.mjs";
import { normalizeSearchText } from "./search-normalize.mjs";
import { createAnalyzeScope } from "../web/analyze-scope.mjs";
import { createAnalyzeTrendsEntry } from "../web/analyze-trends-entry.mjs";
import { mountAnalyzeReferenceEntry } from "../web/analyze-reference-entry.mjs";
import { mountScrollJump } from "../web/scroll-jump.mjs";
import { mountListEntrance } from "../web/list-entrance.mjs";
import { motionStyles } from "../web/motion-styles.mjs";
import { mountChartReference, chartReferenceMarkup, chartReferenceFacts } from "../web/chart-reference.mjs";
import { createChartReferenceState } from "../web/chart-reference-state.mjs";
import { chartReferenceStyles } from "../web/chart-reference-styles.mjs";
import { wireHelpMarkup, wireHelpStyles } from "../web/wire-help.mjs";
import { documentationMarkup } from "../web/documentation.mjs";
import { documentationStyles } from "../web/documentation-styles.mjs";
import { mountAnalyzeControls } from "../web/analyze-controls.mjs";
import { mountAccountSettingsPresentation } from "../web/account-settings-presentation.mjs";
import { createAccountProfile } from "../web/account-profile.mjs";
import { createSourceCollectionState } from "../web/source-collection-state.mjs";
import { createArtifactEligibilityState } from "../web/artifact-eligibility-state.mjs";
import { accountSettingsStyles } from "../web/account-settings-styles.mjs";
import { createMessageMarkdown } from "../web/message-markdown.mjs";
import { activityPage } from "../web/activity-page.mjs";
import { createSavedFilePreview, createPreparedFileInspection, savedFilePreviewStyles } from "../web/saved-file-preview.mjs";
import { mountFirstConnection, firstConnectionMarkup, firstConnectionStyles } from "../web/first-connection.mjs";
import { mountCopilotAgent, copilotAgentStyles } from "../web/copilot-agent.mjs";
import { createToastTimer, toastLingerMs } from "../web/toast.mjs";

export function renderHtmlShell(capability, nonce, accessBootstrap, browserAssets = null, { copilotAgent = false } = {}) {
    const evaluation = browserAssets?.renderer === "react";
    const safeCapability = JSON.stringify(capability).replaceAll("<", "\\u003c");
    const safeAccessBootstrap = JSON.stringify(accessBootstrap ?? null).replaceAll("<", "\\u003c");
    const safeNonce = String(nonce).replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;");
    const features = browserAssets ? null : `(() => {
        const timing = (${createTimingPresentation.toString()})((${createActivityProjection.toString()})(null, null, ["unknown"]).summarize, { compact: true });
        const wording = (${createAssessmentWording.toString()})();
        const dateRangeCalendar = ${createDateRangeCalendar.toString()};
        const toastLingerMs = ${toastLingerMs}, createToastTimer = ${createToastTimer.toString()};
        const pageDefaultSpecs = ${JSON.stringify(pageDefaultSpecs)};
        const searchContract = (${createSearchWireContract.toString()})(${JSON.stringify({
            matchPolicyId: searchWireContract.matchPolicyId, types: searchWireContract.allTypes,
        })});
        return {
        createOperationIcons: () => (${createOperationIcons.toString()})(${JSON.stringify(graphEntityCollections)}),
        timing, wording, reportIdentity: (${createReportIdentity.toString()})(), preparedFrame: ${createPreparedReportFrame.toString()},
        createPagePaths: ${createPagePaths.toString()}, createSearchFields: ${createSearchFields.toString()},
        createPageDefaults: () => (${createPageDefaults.toString()})(pageDefaultSpecs),
        createCardVisibility: ${createCardVisibility.toString()},
        renderDailyTokenChart:${renderDailyTokenChart.toString()}, modelName: ${modelDisplayName.toString()},
        ...(${createUsageReading.toString()})({addedSources:${addedSources.toString()},firstUsageDays:${firstUsageDays.toString()},usageSummary:${usageSummary.toString()},tokenKinds:${JSON.stringify(tokenKinds)},usageQuestions:${JSON.stringify(usageQuestions)},usageThresholds:${JSON.stringify(usageThresholds)},usageTools:${JSON.stringify(usageTools)},modelName:${modelDisplayName.toString()}}),
        mountAnalyzeHomepage: options => (${mountAnalyzeHomepage.toString()})({ ...options, standard: pageDefaultSpecs.analyzeLayout.initial, rowsFor: ${homepageRows.toString()}, pack: ${mountDashboardLayout.toString()} }),
        bindPageDefaults: (prefs, sync) => (${bindPageDefaults.toString()})(prefs, pageDefaultSpecs, sync, ${homepageRows.toString()}),
        createAnalyzeScope: ${createAnalyzeScope.toString()}, createAnalyzeTrendsEntry: ${createAnalyzeTrendsEntry.toString()}, mountAnalyzeControls: ${mountAnalyzeControls.toString()},
        mountFirstConnection: ${mountFirstConnection.toString()},
        mountCopilotAgent: ${mountCopilotAgent.toString()},
        createWorkspaceState: ${createWorkspaceState.toString()},
        createChartDownload: ${createChartDownload.toString()},
        mountAccountSettings: ${mountAccountSettingsPresentation.toString()},
        createAccountProfile: ${createAccountProfile.toString()},
        createMessageMarkdown: ${createMessageMarkdown.toString()},
        activityPage: ${activityPage.toString()},
        createSourceCollectionState: ${createSourceCollectionState.toString()},
        savedFilePreview: ${createSavedFilePreview.toString()},
        preparedFileInspection: ${createPreparedFileInspection.toString()},
        createReportSaveIdentity: ${createReportSaveIdentity.toString()},
        reportWorkspacePresentation: ${reportWorkspacePresentation.toString()}, reportFileChoices: ${JSON.stringify(reportFileChoices)},
        createReportDraftPicker: ${createReportDraftPicker.toString()}, normalizeSearchText: ${normalizeSearchText.toString()},
        createDateRangeCalendar: dateRangeCalendar,
        mountTrends: options => (${mountTrends.toString()})({ ...options, createCalendar: dateRangeCalendar, mountChart: ${mountTrendsChart.toString()}, createTrendPairModel: ${createTrendPairModel.toString()}, mountTrendPair: ${mountTrendPair.toString()} }),
        createReportExperience: options => (${createReportExperience.toString()})({ ...options, createCalendar: dateRangeCalendar }),
        createReportSaveWarning: ${createReportSaveWarning.toString()},
        decoratePreparedReport: ${decoratePreparedReport.toString()},
        enhanceReportReading: ${enhanceReportReading.toString()},
        mountSavedReportBrief: ${mountSavedReportBrief.toString()},
        mountAnalyzeReferenceEntry: ${mountAnalyzeReferenceEntry.toString()}, mountScrollJump: ${mountScrollJump.toString()}, mountListEntrance: ${mountListEntrance.toString()},
        chartReference: { facts: ${chartReferenceFacts.toString()},
            mount: options => (${mountChartReference.toString()})({ ...options, createState: ${createChartReferenceState.toString()} }) },
        liveSearch: { presentHit: ${searchHitPresentation.toString()}, mount: options => (${mountLiveSearch.toString()})({ ...options, contract: searchContract, presentHit: ${searchHitPresentation.toString()} }),
            createState: () => (${createLiveSearchState.toString()})(searchContract), contract: searchContract,
            membership: (...args) => (${createSearchMembership.toString()})(...args, searchContract), frozenFrame: ${createFrozenReportFrame.toString()} },
        periodComparison: { createState: options => (${createPeriodComparisonState.toString()})({ ...options, searchContract }),
            createPresentation: ${createPeriodComparisonPresentation.toString()},
            mount: ${mountPeriodComparison.toString()} },
        createExperience:${createAssessmentExperience.toString()},
        readerSections:${createReaderSections.toString()},
        createPresentation: contract => (${createAssessmentPresentation.toString()})({ ...contract, timing, wording }),
        createControls:${createAssessmentControls.toString()},
        mountConsent:${mountConsentSetup.toString()},
        createReportComparison: () => (${createReportComparison.toString()})(wording, timing.duration),
        createArtifactDeletion: options => (${createSavedArtifactDeletion.toString()})({
            ...options, createEligibilityState: ${createArtifactEligibilityState.toString()} }),
        mountRecollection:${mountRecollection.toString()},describeRecollection:${describeRecollection.toString()},
        copilotFacts: (${createCopilotFacts.toString()})(),
        fetchPatterns: (${createFetchPatterns.toString()})(),
        createToolIntentionSetting: ${createToolIntentionSetting.toString()}
    }; })()`;
    return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="description" content="Inspect recorded Work IQ evidence from GitHub Copilot chats and prepare reviewed product feedback reports.">
<title>${PRODUCT_TITLE}</title>
<link rel="icon" type="image/svg+xml" href="${FAVICON_PATH}">
<script nonce="${safeNonce}">const evidenceTheme = (${initializeTheme.toString()})(${JSON.stringify(Object.keys(palettes))});const evidenceNavigation = (${initializeNavigationPreference.toString()})();${browserAssets
        ? "globalThis.__wireAppearance = { theme: evidenceTheme, navigation: evidenceNavigation };"
        : `const mountNavigation = ux => (${mountSidebarNavigation.toString()})(ux, evidenceNavigation);`}</script>
<style>${styles}${deletionStyles}${recollectionStyles}${assessmentPresentationStyles}${reportComparisonStyles}${periodComparisonStyles}${trendsStyles}${searchFieldStyles}${liveSearchStyles}${chartReferenceStyles}${wireHelpStyles}${documentationStyles}${accountSettingsStyles}${savedFilePreviewStyles}${firstConnectionStyles}${copilotAgentStyles}${motionStyles}${paletteTokens}${galleryStyles}</style>${browserAssets
        ? browserAssets.styles.map(url => `<link rel="stylesheet" href="${url.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;")}">`).join("") : ""}</head>
<body class="analyze-shell"${copilotAgent ? " data-copilot-agent" : ""}><template id="wireIconLicense">${lucideLicense.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")}</template><a class="skip-link" href="#main">Skip to content</a>
<header class="app-header"><div class="header-inner">
  <div id="shellBrand" class="brand"><a class="brand-home" href="/" data-nav="analyze" aria-label="${PRODUCT_TITLE} - Analyze">${brandLockup}${brandDarkLockup}${brandCompactMark}</a>
  <button id="navigationCollapse" class="navigation-collapse" type="button" aria-label="Collapse navigation" aria-expanded="true" aria-controls="navigationContent">${uxIcons["navigation-collapse"]}</button></div>
  <div class="workspace-toolbar"><div class="workspace-toolbar-inner">
  <button id="navigationToggle" class="navigation-toggle quiet" type="button" aria-label="Open navigation" aria-expanded="false" aria-controls="navigationDrawer" hidden></button>
  ${liveSearchMarkup}
  <div class="workspace-utilities">
  <div class="theme-control"><button type="button" id="themePreference" class="theme-trigger" role="switch" aria-label="Dark theme" aria-checked="false"></button></div>
  </div>
  </div></div>
</div></header>
<aside id="sidebar" class="app-sidebar" aria-label="Navigation">
  <div id="navigationContent" class="navigation-content">
    <section class="navigation-workspace" aria-labelledby="workspaceNavigationTitle">
      <h2 id="workspaceNavigationTitle" class="navigation-group-label">Workspace</h2>
      <nav class="primary-navigation" aria-label="Main navigation">
        <a href="/" data-nav="analyze"><span class="navigation-label">Analyze</span></a>
        <a href="/trends" data-nav="trends"><span class="navigation-label">Trends</span></a>
        <a href="/reports" data-nav="reports"><span class="navigation-label">Reports</span></a>
        <a id="comparePeriods" href="/compare" data-nav="compare"><span class="navigation-label">Compare</span></a>
      </nav>
    </section>
    <section id="analyzeTools" class="analyze-tools" aria-label="Analyze tools" hidden>
      <h2 class="navigation-group-label">Analyze tools</h2><div id="analyzeReturnActions"></div><div id="analyzeToolActions"></div>
    </section>
    <div class="navigation-bottom">
    ${browserAssets ? `<nav class="primary-navigation documentation-navigation" aria-label="Documentation"><a href="/documentation" data-nav="documentation"><span class="navigation-label">Documentation</span></a></nav>` : ""}
    <div id="navigationFooter" class="navigation-footer">
      <div id="wireAccountEntry" hidden></div>
      <nav class="footer-utilities" aria-label="Utility navigation">
        <a id="openEvidenceHelp" href="/help" aria-label="Help"></a>
        <button type="button" id="wireFeedback" class="icon-only" aria-label="Feedback" aria-haspopup="dialog" popovertarget="wireFeedbackPanel"></button>
        <a href="/settings" data-nav="settings" aria-label="Settings"></a>
      </nav>
    </div></div>
  </div>
</aside>
<template id="reportBrand">${brandMark}${brandDarkMark}</template>
<template id="reportBrandV1">${brandV1Mark}${brandV1DarkMark}</template>
<template id="reportBrandV2">${brandLockup}${brandDarkLockup}</template>
<dialog id="navigationDrawer" class="navigation-drawer" aria-labelledby="navigationTitle"><div class="drawer-heading"><h2 id="navigationTitle">Navigation</h2><button type="button" id="closeNavigation" class="quiet" aria-label="Close navigation">Close</button></div><div id="drawerBrand"></div><div id="drawerContent"></div></dialog>
<main id="main" tabindex="-1">
  <div id="wireToasts" class="wire-toasts">${browserAssets ? `<aside id="appUpdateNotice" class="wire-toast" data-layout="stacked" aria-labelledby="appUpdateHeading" inert>
    ${uxIcons["update-available"]}${uxIcons["result-success"]}${uxIcons.warning}<div class="app-update-copy wire-toast-copy" role="status"><strong id="appUpdateHeading">WIRE update available</strong><p id="appUpdateDetail"></p></div>
    <div class="app-update-actions wire-toast-actions"><button id="appUpdateApply" class="primary app-update-action" type="button">Update and restart</button>
      <a id="noticeReleaseNotes" class="navigation-action" hidden>What's new ${uxIcons.forward}</a></div>
    <button id="appUpdateDismiss" class="quiet wire-toast-close" type="button" aria-label="Dismiss">${uxIcons.close}</button></aside>` : ""}</div>
  ${browserAssets ? `
  <dialog id="appUpdateFence" aria-labelledby="appUpdateFenceTitle" aria-describedby="appUpdateHint">
    <div role="status" aria-atomic="true"><div class="app-update-title"><span id="appUpdateActivity" aria-hidden="true" data-step="4">${updateMark}</span><h2 id="appUpdateFenceTitle">Checking the new version</h2></div>
    <p id="appUpdateHint"></p></div>
<ol id="appUpdateSteps" class="update-steps" aria-hidden="true"><li data-state="done">Prepare</li><li data-state="done">Install</li><li data-state="done">Restart</li><li data-state="done">Reconnect</li><li data-state="current">Check</li></ol>
    <button id="appUpdateRecover" type="button" hidden>Check restart status</button></dialog>` : ""}
  <p id="wireAnalysisSearchNotice" class="notice" role="status" hidden></p>
  <p id="themeStorageNotice" class="notice" role="status" hidden>Theme preference cannot be saved in this browser. Your choice applies to this panel only.</p>
  <p id="navigationStorageNotice" class="notice" role="status" hidden>Navigation preference cannot be saved in this browser. Your choice applies to this panel only.</p>
  <p id="timeZoneNotice" class="notice" role="status" hidden></p>
  <section id="accessShell" class="page-heading" aria-label="WIRE workspace" hidden>
    <div><h1 id="accessPageTitle">Analyze</h1><p>Saved activity on this device</p></div>
    <div class="page-actions"><a id="accessSettings" class="text-link" href="/settings">Connection settings</a><button id="accessAccount" type="button" class="quiet">WIRE account</button><button id="accessRetry" type="button" class="quiet" hidden>Read current access</button></div>
  </section>
  <div id="message" class="notice" role="status" aria-live="polite" hidden></div>
  ${browserAssets ? '<p id="appUpdateEditStatus" class="notice" role="status" hidden></p>' : ""}
  <section id="loading" class="loading-state" aria-label="Loading your activity" aria-busy="true"><div class="skeleton heading"></div><div class="skeleton summary"></div><div class="skeleton chart-placeholder"></div><p id="loadingStatus" role="status">Loading your recorded activity...</p></section>
  <div id="workspace" hidden>
    <p id="navigationPending" class="navigation-pending" role="status" hidden></p>
    <nav id="breadcrumbs" class="breadcrumbs" aria-label="Breadcrumb"></nav>
    <div class="page-heading"><div><p id="pageIdentity" class="session-label" hidden>${chatCopy.nameLabel}</p><h1 id="pageTitle">Analyze</h1><p id="pageIntro">Explore recorded interactions, calls and their results.</p><div id="pageProject"></div></div><div id="pagePrimaryActions" class="page-actions"><a id="pageAction" class="button-link" href="/reports?task=create">Create report</a></div>
    <div id="reportSelectionBar" class="report-selection-bar contextual-bar" aria-label="View and report selection" hidden>
      <div id="activitySelectionContext" class="contextual-summary"><p id="activitySelectionSummary" role="status">No requests selected</p><span id="activitySelectionScope" class="muted"></span></div>
      <div id="pageHeadingActions" class="contextual-actions" role="group" aria-label="View and report selection actions"><span id="contextReturn" hidden></span><a id="reportContextAction" class="button-link" href="/" hidden>Back to Analyze</a><button id="activityClearSelection" type="button" data-clear-selection>Clear selection</button></div>
    </div>
    </div>
    <div id="sourceFoundNotice" class="source-found-notice" role="status" data-state="hidden" hidden>${uxIcons.connection}<p id="sourceFoundText"></p><div class="source-found-actions"><button id="sourceFoundDismiss" type="button" class="quiet">Dismiss</button><button id="sourceFoundReview" type="button">Review and connect</button></div></div>
    <nav id="analyzeReferenceEntry" class="wire-section-nav" aria-label="Analyze sections" hidden>
      <button id="analyzeResultsSection" class="quiet" type="button" aria-current="page">${uxIcons["section-overview"]}Results</button>
      <button id="openChartReference" class="quiet" type="button" aria-label="Guide: How to read these charts" aria-controls="meaning">${uxIcons["section-guide"]}<span class="analyze-entry-label">Guide</span></button>
    </nav>
    <div id="analyzeResultCommands" role="group" aria-label="Result scope and commands" hidden>
      <div id="analyzeResultScope"><div id="analyzeScopeSummary" class="analyze-scope-summary"><p id="analyzeScopeError" class="analyze-scope-error" role="alert" hidden>${uxIcons.warning}<span id="analyzeScopeErrorText"></span></p><p id="analyzeScopeStatus" class="analyze-scope-status" role="status" hidden></p><p id="analyzeScopeCaption" class="analyze-scope-caption"></p><div id="analyzeSourceCoverage" hidden></div></div></div>
      <div id="analyzeToolbar" class="analyze-toolbar" hidden><div class="workspace-command-tools"><button id="analyzeRefresh" class="quiet" type="button" aria-label="Refresh"><span id="analyzeRefreshLabel">Refresh</span></button><button id="openAnalyzeFilters" class="quiet filter-entry" type="button" aria-label="Filters and view" aria-haspopup="dialog" aria-expanded="false" aria-controls="analyzeFilterDialog">${uxIcons.filter}<span class="analyze-entry-label filter-entry-label">Filters</span></button></div><span id="analyzeRefreshStatus" class="visually-hidden" role="status" aria-live="polite"></span></div>
    </div>
    <section id="analyzePopulation" class="analyze-population" aria-label="Choose recorded activity"><h2 id="filterHeading" class="filter-heading">${uxIcons.filter}Filters</h2><section id="periodComparisonSetup" aria-labelledby="periodComparisonTitle" hidden></section></section>
    <dialog id="analyzeFilterDialog" class="analyze-filter-dialog" aria-labelledby="filterHeading"><div id="analyzeFilterPanel" class="analyze-filter-panel">
      <div class="analyze-filter-heading"><div id="analyzeFilterHeading"></div><button id="closeAnalyzeFilters" type="button" class="quiet icon-only" aria-label="Close filters and view">${uxIcons.close}</button></div>
      <div id="analyzeFilterFields"></div><div id="analyzeAppliedFilters"></div>
      <fieldset id="analyzeViewControls" class="analyze-view-controls"><legend>View</legend></fieldset>
      <div id="analyzeSourceContext"></div>
    </div></dialog>
    ${firstConnectionMarkup}
    <section id="freshActivity" class="fresh-activity" aria-label="Update recorded activity" hidden>
      <h3 id="freshHeading" hidden>Recorded activity</h3>
      <div class="fresh-controls">
        <button id="checkActivity" type="button" class="quiet">Refresh</button>
        <button id="freshStoredRead" type="button" class="quiet icon-action" hidden>${uxIcons.database}<span>Reload saved data</span></button>
        <div class="fresh-details">
          <details id="freshHelp"><summary>Update details</summary><div id="freshHelpBody" class="fresh-help-body"><p>Refresh checks approved local history; without approval, it reads stored activity only. Paused collection stays paused. It does not run Work IQ or Graph queries.</p><p>History coverage is for all eligible chats, not this view's filters. No new records does not mean complete history.</p><div id="freshCoverageDetails" hidden></div><p id="freshCheckDetails" hidden></p></div></details>
        </div>
        <div id="freshResult" class="fresh-result">
          <div role="status" aria-live="polite" aria-atomic="true"><div class="fresh-result-summary"><p id="freshStatus" hidden></p><p id="freshChecked" class="muted" hidden></p></div><p id="freshContextMessage" class="muted" hidden></p><span id="freshCoverageAnnouncement" class="visually-hidden"></span></div>
          <div class="fresh-result-meta"><a id="freshIssues" href="/settings?section=connection&setting=source-paths" data-settings-link hidden>Review source</a></div>
          <div id="storedRefresh" class="stored-refresh" hidden><button id="refreshBtn" type="button" class="quiet" aria-describedby="freshStatus freshContextMessage storedRefreshHelp">Read stored activity</button><p id="storedRefreshHelp" hidden></p></div>
        </div>
      </div>
    </section>
    <p id="freshAwayNotice" class="notice" role="status" hidden><strong>Recorded activity update:</strong><span id="freshAwayStatus"></span> <a id="freshAwayLink" href="/settings?section=connection&setting=collect-now" data-settings-link>View activity update</a></p>
    <div id="collectionNotice" class="collection-notice" hidden><p role="status" aria-live="polite">${uxIcons.warning}<span id="collectionNoticeText"></span></p><button id="collectionRetry" hidden>Retry</button><a id="collectionNoticeAction" href="/settings" data-settings-link class="text-link">Open Settings</a></div>
    <p id="newDataNotice" class="notice" role="status" hidden></p>
    <div id="settingsDraftNotice" class="notice settings-draft-notice" role="status" hidden><span>Unsaved Settings changes are kept in this panel.</span><a href="/settings" data-settings-link>Return to Settings</a></div>
    ${settingsMarkup}
    ${wireHelpMarkup}
    ${documentationMarkup}
    <section id="sessionAnalysis" class="session-analysis" aria-label="Copilot chat analysis" hidden></section>
    <form id="filters" class="filters" aria-label="Activity filters">
      <div class="filter-scroll" role="region" aria-label="Filter row" aria-describedby="filterScrollHelp" tabindex="0" data-ux-tooltip-boundary><div class="period-controls"><div class="primary-single-fields">
      <label>Dates<select id="dateFilter"><option value="capture">All dates</option><option value="day">Today</option><option value="week">This week</option><option value="month">This month</option><option value="7">Last 7 days</option><option value="14">Last 14 days</option><option value="30">Last 30 days</option><option value="custom">Custom dates</option></select></label>
      <label>Source<select id="sourceFilter"><option value="all">All sources</option></select></label>
      <label>Tool<select id="toolFilter"><option value="all">All tools</option></select></label>
      <label>Service involved<select id="serviceAssociationFilter" aria-describedby="serviceFocusScope"><option value="all">All services</option></select></label>
      </div><div class="primary-multiple-fields">
      <div id="resultSummary" class="home-result-filter" role="group" aria-labelledby="resultFilterLabel" aria-describedby="resultFilterScope"><div class="result-filter-field"><label id="resultFilterLabel" for="outcomeFilter">Outcome</label><div class="local-filter-row"><select id="outcomeFilter" multiple data-select-mode="multiple" aria-describedby="resultFilterScope"></select><span class="filter-clear-slot"><button id="clearResultFilter" type="button" class="quiet filter-clear" aria-label="Cancel pending outcome filter" hidden></button></span></div></div></div>
      <div id="promptAuthorSummary" class="prompt-author-filter result-filter-field" role="group" aria-labelledby="promptAuthorFilterLabel">
        <label id="promptAuthorFilterLabel" for="promptAuthorFilter">Prompt author</label>
        <div class="local-filter-row"><select id="promptAuthorFilter" multiple data-select-mode="multiple" data-all-label="All authors" data-empty-hint="Select at least one prompt author." data-selection-noun="authors" aria-describedby="promptAuthorFilterHelp"><option value="user" selected>Human prompts</option><option value="agent" selected>Agent prompts</option></select><span class="filter-clear-slot"><button id="clearPromptAuthorFilter" type="button" class="quiet filter-clear" aria-label="Cancel pending author filter" hidden></button></span></div>
        <p id="promptAuthorFilterHelp" class="visually-hidden">Filters by the originating prompt. Calls made by an agent stay with the prompt they belong to. All also includes prompts WIRE couldn't read a sender for.</p>
      </div>
      <div id="originSummary" class="prompt-author-filter result-filter-field origin-filter" role="group" aria-labelledby="originFilterLabel" hidden>
        <label id="originFilterLabel" for="originFilter">Source</label>
        <div class="local-filter-row"><select id="originFilter" multiple data-select-mode="multiple" data-all-label="All sources" data-empty-hint="Select at least one source." data-selection-noun="sources" aria-describedby="originFilterHelp"><optgroup label="GitHub Copilot"><option value="app" selected>App</option><option value="cli-windows" selected>CLI (Windows)</option><option value="cli-wsl" selected>CLI (WSL)</option></optgroup></select><span class="filter-clear-slot"></span></div>
        <p id="originFilterHelp" class="visually-hidden">Filters GitHub Copilot activity by where it was recorded.</p>
      </div>
      <div id="chatStateSummary" class="prompt-author-filter result-filter-field chat-state-filter" role="group" aria-labelledby="chatStateFilterLabel" hidden>
        <label id="chatStateFilterLabel" for="chatStateFilter">Chats</label>
        <div class="local-filter-row"><select id="chatStateFilter" multiple data-select-mode="multiple" data-all-label="All chats" data-empty-hint="Select at least one kind of chat." data-selection-noun="kinds of chat" aria-describedby="chatStateFilterHelp"><option value="active" selected>Active</option><option value="archived" selected>Archived</option><option value="deleted" selected>Deleted</option></select><span class="filter-clear-slot"></span></div>
        <p id="chatStateFilterHelp" class="visually-hidden">Filters GitHub Copilot activity by whether its chat is active, archived or deleted in the Copilot app.</p>
      </div>
      </div></div></div>
      <div class="filter-utilities"><details id="moreFilters" class="more-filters"><summary id="moreFiltersToggle">More filters</summary><div class="secondary-filters period-controls">
      <label>Response model<select id="modelFilter" aria-describedby="modelFilterHelp"><option value="all">All models</option></select></label>
      <label>Activity category<select id="serviceFilter"><option value="all">All categories</option></select></label>
      <label>Copilot project<select id="projectFilter"><option value="all">All projects</option></select></label>
      <label>Copilot chat<select id="chatFilter"><option value="all">All Copilot chats</option></select></label>
      <label>Evidence layer<select id="layerFilter"><option value="tool">Work IQ calls</option><option value="direct-request">Graph API call sites</option><option value="recorded-http">Call sites with HTTP status</option><option value="reported-api">Tool-returned API entries</option><option value="http">HTTP recorder captures</option><option value="code-reference">Graph code references</option></select></label>
      <label>Collection<select id="scopeFilter"><option value="all">All activity</option><option value="history">Chats WIRE still collects</option><option value="legacy">Chats WIRE no longer collects</option></select></label>
      </div></details></div>
      <p id="filterScrollHelp" class="visually-hidden"></p>
      <p id="modelFilterHelp" class="visually-hidden">Work IQ tool calls answered by this model. When an interaction recorded several models, a call counts under the model that answered its turn.</p>
      <p id="resultFilterScope" class="visually-hidden"></p>
      <div id="dateFields" class="date-fields" hidden><label><span>From</span><input id="fromFilter" type="date" aria-describedby="dateError"></label><label><span>To</span><input id="toFilter" type="date" aria-describedby="dateError"></label><div class="date-actions"><button id="applyDates" type="submit">Apply dates</button><button id="clearDates" type="button" class="quiet" aria-label="Clear date filter">Clear</button></div><p id="dateError" class="error" role="alert" hidden></p></div>
      <p id="resetScopeHelp" class="visually-hidden">Clear filters and Search. Report choices and saved activity stay unchanged.</p>
    </form>
    <div id="appliedFilters" class="applied-filters"><div id="filterChips" class="filter-chips" aria-label="Applied filters"></div><div id="filterTools" class="filter-tools"><button id="resetView" class="reset-view quiet" type="button" aria-describedby="resetScopeHelp" disabled>Reset filters</button></div></div>
    <div id="serviceFocus" class="service-focus" hidden><p id="serviceFocusScope" role="status"></p><button id="addServiceContext" type="button" class="quiet" hidden>Include calls with missing service details</button></div>
    <p id="periodResult" role="status" aria-live="polite"></p><p id="periodHint"></p><p id="periodUncounted" class="period-uncounted" hidden></p>
    <div id="periodCoverage" class="period-coverage" hidden><p id="periodCoverageText"></p><a id="periodHistoryLink" href="/settings?section=connection&setting=history-window" data-settings-link>History settings</a></div>
    <section id="periodComparison" class="period-comparison" aria-labelledby="periodComparisonResultsTitle" hidden></section>
    <div id="viewingContext" class="viewing-context" role="region" aria-label="Current viewing context"></div>
    <div id="scopeResetActions" class="scope-reset-actions" hidden></div>
    <section id="serviceEvidenceSummary" class="service-evidence-summary" aria-labelledby="serviceEvidenceTitle" hidden></section>
    <section id="homeView" aria-labelledby="chartTitle">
      <div id="analyzeEmptyScope" hidden></div>
      <div id="copilotAgentHint" class="copilot-agent-hint" hidden></div>
      <section id="analyzeFigures" class="analyze-figures" aria-labelledby="analyzeFiguresTitle" hidden><h2 id="analyzeFiguresTitle" class="visually-hidden">At a glance</h2><div id="analyzeFiguresContent" class="analyze-figure-grid"></div></section>
      <div class="analyze-dashboard">
      <div class="analyze-chart-grid">
      <section class="analyze-chart-main" aria-labelledby="chartTitle">
      <div class="insight-header"><div class="view-switch" role="group" aria-label="Chart view"><button data-chart="time" aria-pressed="true">Over time</button><button data-chart="workload" aria-pressed="false">By category</button><button data-chart="endpoint" aria-pressed="false">By path or operation</button><button data-chart="origin" aria-pressed="false" hidden>By source</button></div></div>
      <div class="chart-panel"><div class="chart-heading"><h2 id="chartTitle">Assistant activity</h2></div><div id="chart"></div><div id="chartFooter" class="chart-footer"></div></div>
      </section>
      <div class="analyze-outcome-summary"><div id="outcomeChart"></div></div>
      </div>
      <section id="analyzeUsage" class="percentage-card analyze-usage" data-breakdown="usage" aria-labelledby="analyzeUsageTitle">
        <div class="percentage-card-heading"><h3 id="analyzeUsageTitle">Token usage</h3></div><div id="analyzeUsageContent"></div>
      </section>
      ${evaluation ? "" : '<div id="percentageCharts"></div>'}
      </div>
      <div class="chart-actions"><a id="exploreLink" class="text-link" href="/" hidden>Explore the requests behind this chart</a></div>
    </section>
    <section id="activityView" hidden aria-labelledby="activityTitle"><div id="activityListContext" class="section-heading activity-list-context"><h2 id="activityTitle" class="visually-hidden" tabindex="-1">Activity</h2><p id="activityListSummary" class="list-summary" role="status" tabindex="-1" aria-describedby="activityListScope"></p><p id="activityListScope" class="activity-list-scope" hidden></p><label class="search-label" hidden>Legacy private search<input id="activitySearch" type="search" placeholder="Search" autocomplete="off"></label><button id="clearActivitySearch" type="button" class="quiet" hidden>Clear legacy search</button></div>
      <div id="coverageNotice" class="activity-evidence-context" hidden><span id="activityCoverageGap"></span> <a href="/collection-status?setting=collection-details" data-settings-link>Collection status</a></div>
      <div id="analyzeResultActions" class="analyze-result-actions"></div>${evaluation
        ? '<div id="activityList"></div><div id="activityPager" class="pager"></div>'
        : '<div id="activityPager" class="pager"></div><div id="activityList"></div>'}</section>
    ${evaluation ? '<section id="frontendBreakdowns" hidden aria-label="Activity breakdowns"><div id="percentageCharts"></div></section>' : ""}
    <section id="analyzeReference" class="analyze-reference" hidden aria-label="Chart guide">${chartReferenceMarkup}</section>
    <section id="trendsView" hidden aria-label="Trends"></section>
    <section id="reportsView" hidden aria-label="Reports">
      <nav id="reportSections" class="wire-section-nav" aria-label="Report sections" hidden><a id="reportOverviewLink" href="/reports">Overview</a><a id="viewAllSavedReports" href="/reports?task=library">Saved library</a></nav>
      <nav id="reportTaskNav" class="report-task-nav" aria-label="Reports tasks"><a id="reportLibraryLink" class="button-link quiet" href="/reports">Back to Reports</a><a id="reportCreateLink" class="button-link" href="/reports" hidden>Reports</a></nav>
      <div class="report-start"><div id="reportPreviewContext" class="report-preview-controls contextual-bar"><p id="previewSelectionSummary" role="status">No requests selected</p><div id="reportSelectionActions" class="report-selection-actions"><button id="reportClearSelection" type="button" data-clear-selection>Clear selection</button><button id="exportBtn" class="primary" disabled>Preview report</button></div></div></div>
      <p id="reportTimeContext" class="muted"></p>
      <fieldset class="export-scope"><legend class="visually-hidden">Activity to include</legend><div class="scope-choices">
        <label class="scope-choice"><input type="radio" name="reportScope" value="all"><span><strong>All collected activity</strong><small id="scopeCount-all">Loading scope...</small></span></label>
        <label class="scope-choice"><input type="radio" name="reportScope" value="current"><span><strong>Current Analyze view</strong><small id="scopeCount-current">Loading scope...</small></span></label>
        <label class="scope-choice"><input type="radio" name="reportScope" value="selected" checked><span><strong>Selected interactions</strong><small id="scopeCount-selected">0 interactions</small></span></label>
      </div><p id="reportScopeChoiceHelp" class="scope-choice-help"></p><p id="scopeSummary" class="scope-summary" role="status"></p><p id="scopeExplanation" class="scope-explanation"></p>
      <div class="report-author-choice"><label for="reportPromptAuthorFilter">Authors in report</label><select id="reportPromptAuthorFilter" multiple data-select-mode="multiple" data-select-presentation="filter" data-all-label="All prompt authors" data-empty-hint="Select at least one prompt author." data-selection-noun="authors"><option value="user" selected>Human prompts</option><option value="agent" selected>Agent prompts</option></select><p id="reportPromptAuthorSummary" class="scope-summary" role="status"></p><p id="reportPopulationNote" class="context-help-note" role="status"></p><div id="reportOriginChoice" class="report-origin-choice" hidden><label for="reportOriginFilter">Sources in report</label><select id="reportOriginFilter" multiple data-select-mode="multiple" data-select-presentation="filter" data-all-label="All sources" data-empty-hint="Select at least one source." data-selection-noun="sources"><optgroup label="GitHub Copilot"><option value="app" selected>App</option><option value="cli-windows" selected>CLI (Windows)</option><option value="cli-wsl" selected>CLI (WSL)</option></optgroup></select></div></div>
      <div id="reportMatchingContext" class="report-matching-context"></div>
      <p class="scope-explanation">Reloading discards this draft.</p>
      <details id="scopeDetails" class="detail-disclosure"><summary>Scope and exclusions</summary><div id="scopeExclusions"></div></details></fieldset>
      <div class="report-options">
        <div class="report-text-options">
        <div class="report-title-field"><label for="reportTitle">Report name</label><input id="reportTitle" type="text" maxlength="200" autocomplete="off" spellcheck="false" aria-describedby="reportTitleHelp"><p id="reportTitleHelp" class="context-help-note">Detected personal details in the name are hidden in saved files.</p></div>
        <fieldset id="promptOptions"><legend class="visually-hidden">Report text</legend>
          <label class="prompt-choice"><input type="radio" name="promptMode" value="none"><span><strong>Leave out prompts and replies</strong><span>Prompt lengths are still shown, without the words. Notes and error messages may still contain personal details.</span></span></label>
          <label class="prompt-choice"><input type="radio" name="promptMode" value="masked" checked><span><strong>Mask detected details</strong><span>WIRE can miss names and sensitive wording. Original chats stay unchanged.</span></span></label>
          <label class="prompt-choice"><input type="radio" name="promptMode" value="original"><span><strong>Keep chat details</strong><span>Personal details may be included. Detected credentials are still removed.</span></span></label>
        </fieldset>
          <label class="prompt-choice"><input id="reportRecordedContext" type="checkbox" aria-describedby="reportRecordedContextHelp"><span><strong>Include linked requests and replies</strong><span>Up to one linked request before and one after each included interaction, with available replies. Not the whole chat.</span></span></label>
          <p id="reportRecordedContextHelp" class="context-help-note" hidden></p>
          <fieldset id="reportUsageOptions"><legend>Token usage</legend>
            <label class="prompt-choice"><input id="usageTokens" type="checkbox" checked>Include token &amp; cache breakdown</label>
            <label class="prompt-choice"><input id="usageRows" type="checkbox">Include per-interaction table</label>
          </fieldset>
          <label class="prompt-choice"><input id="reportResultText" type="checkbox"><span><strong>Include error messages from the calls</strong><span>Only error details WIRE retained. Detected personal details stay hidden.</span></span></label>
        </div>
        <fieldset id="formatOptions" aria-label="Formats"><div class="format-choices">
          ${Object.entries(reportFileChoices).map(([format, { name }]) => `<label><input type="checkbox" value="${format}"${format === "html" ? " checked" : ""}><span>${name}</span></label>`).join("")}
        </div><p id="formatError" class="notice error" role="alert" hidden>Choose at least one format.</p>
        <details id="additionalMasking" class="detail-disclosure"><summary>Hide specific words</summary><label class="report-field" for="manualTerms">Names or phrases WIRE missed</label><textarea id="manualTerms" rows="4" autocomplete="off" spellcheck="false" placeholder="One name or phrase per line"></textarea><p>For example, Avery Chen hides that exact name in report copies, ignoring case. Original chats stay unchanged.</p></details>
        </fieldset>
        <p class="report-privacy-note">Scanned on this device. Local saving isn't permission to share.</p>
      </div>
      <section id="reportRequests" class="report-scope-details" aria-labelledby="reportRequestsTitle"><h3 id="reportRequestsTitle" class="visually-hidden">Choose interactions</h3><div class="scoped-search"><label for="reportRequestSearch">Find an interaction</label>${searchFieldMarkup({ id: "reportRequestSearch", clearId: "clearReportRequestSearch", placeholder: "Prompt, conversation or source", describedBy: "reportRequestSearchHelp" })}<p id="reportRequestSearchHelp" class="visually-hidden">Filters available cards only; report selection is unchanged.</p><p id="reportRequestSearchCount" class="search-count" role="status"></p></div><div id="reportList" class="report-selection-list"></div></section>
      <section id="savedReportsPanel" aria-label="Saved report library"><section id="bundles" class="saved-library" aria-labelledby="savedLibraryTitle"><div class="saved-library-heading"><div class="saved-library-title"><h2 id="savedLibraryTitle" tabindex="-1">Saved reports</h2>
        <div class="saved-library-context"><p id="savedReportCount"></p></div></div>
        <div class="saved-library-tools"><div class="scoped-search"><label for="savedReportSearch" class="visually-hidden">Find a saved report</label>${searchFieldMarkup({ id: "savedReportSearch", clearId: "clearSavedReportSearch", placeholder: "Search reports", describedBy: "savedReportSearchHelp" })}<p id="savedReportSearchHelp" class="visually-hidden">Search titles, IDs, dates, formats, prompt modes and time zones, not report contents.</p></div><label for="savedReportOrder" class="visually-hidden">Preparation order</label><select id="savedReportOrder" data-select-presentation="filter"><option value="newest">Newest first</option><option value="oldest">Oldest first</option></select></div></div>
        <p id="savedReportSearchCount" class="search-count" role="status"></p><div id="bundleList"></div>
        <div id="savedLibraryManagement" class="saved-report-menu" popover="auto" role="dialog" aria-label="Saved-report options"><button id="deleteAllReports" type="button" class="quiet danger">Delete all saved reports</button></div>
      </section></section><section id="savedReportReader" aria-labelledby="pageTitle" hidden></section></section>
  </div>
</main>
<div id="contextSidebarParking" hidden></div>
<dialog id="contextSidebar" aria-labelledby="contextSidebarTitle">
  <header class="context-sidebar-header"><h2 id="contextSidebarTitle" tabindex="-1">Interaction</h2><p id="contextSidebarOrigin" class="context-sidebar-origin" hidden></p><div class="context-sidebar-controls"><div id="readerWidthControls" hidden><button id="narrowInteraction" type="button" class="quiet icon-only" aria-label="Narrow interaction"></button><button id="widenInteraction" type="button" class="quiet icon-only" aria-label="Widen interaction"></button></div><button id="expandInteraction" type="button" class="quiet icon-only" hidden></button><button id="closeContextSidebar" type="button" class="quiet icon-only" aria-label="Close interaction"></button></div></header>
  <div id="readerResize" role="separator" aria-label="Interaction width" aria-orientation="vertical" aria-controls="contextSidebarBody" tabindex="0" hidden></div>
  <div id="contextSidebarBody"><section id="requestView" aria-labelledby="contextSidebarTitle"><div id="requestContent"></div></section></div>
  <footer id="contextSidebarFooter"></footer>
</dialog>
<dialog id="overlay" aria-labelledby="dialogTitle"><div class="dialog-head"><h2 id="dialogTitle"></h2><div class="report-selection-actions"><button type="button" id="clearPreviewSelection" data-clear-selection hidden>Clear selection</button><button id="closeDialog" class="quiet">Close</button></div></div><div id="detail" class="dialog-body"></div></dialog>
<dialog id="deleteDialog" class="decision-frame" data-decision-kind="destructive" aria-labelledby="deleteTitle" aria-describedby="deleteBoundary">
  <div class="delete-heading"><span id="deleteWarningIcon" aria-hidden="true"></span><h2 id="deleteTitle">Delete collected activity</h2></div>
  <div class="decision-body">
  <form id="deleteScopeForm">
    <p id="deleteBoundary">Deletes this app's collected activity and associated local copies, not your Copilot chats or source files.</p>
    <fieldset><legend>Choose what to delete</legend><label class="delete-choice"><input type="radio" name="deletionScope" id="deleteRange" value="range" checked>Custom date range</label><label class="delete-choice"><input type="radio" name="deletionScope" id="deleteAll" value="all">All collected activity</label></fieldset>
    <div id="deleteDateFields"><label><span>From</span><input id="deleteFrom" type="date"></label><label><span>To</span><input id="deleteTo" type="date"></label></div>
    <fieldset id="deleteSources" class="privacy-sources" hidden><legend>Sources</legend><label class="delete-choice"><input type="checkbox" id="deleteSourcesAll" checked>All sources</label><div id="deleteSourceChoices" class="privacy-source-choices"></div></fieldset>
    <p class="muted">View filters don’t limit deletion. Choosing a date range keeps records without a known date.</p>
    <button id="deletePreview" type="submit">Preview deletion</button>
  </form>
  <div id="deleteConfirmation" hidden><div class="decision-scope"><p id="deleteSummary"></p><button id="deleteChangeScope" type="button" class="quiet" hidden>Change scope</button></div><p id="deleteBreakdown"></p><p id="deleteLinkedInsights" hidden></p><p id="deleteCopies"></p><p>Deleted activity will not return during normal collection. New calls can still be collected.</p><p class="delete-irreversible">Permanent local deletion. This cannot be undone.</p><details class="reading-section"><summary>Deletion details</summary><p id="deleteZone" class="muted"></p><p id="deleteLinkedDetails" class="muted" hidden></p><p class="muted">This preview expires in two minutes. Changing the scope requires a new preview. Previously unread history can still arrive. Missing calls and results in Settings is a separate check; it never brings back deleted activity, replies or annotations.</p><p class="muted">Source approval and collection preferences stay unchanged. WIRE cleans its managed snapshots and collector context. Saved reports, downloads and other backups may retain copies.</p></details></div>
  <p id="deleteStatus" class="decision-status" role="status" aria-live="polite" aria-atomic="true" tabindex="-1"></p>
  </div>
  <div class="delete-actions"><button id="deleteCancel" type="button" autofocus>Cancel</button><button id="deleteCheck" type="button" data-decision-action="check" hidden>Check deletion result</button><button id="deleteConfirm" type="button" class="danger" data-decision-action="commit" disabled>Delete records</button></div>
</dialog>
${recollectionMarkup}
${browserAssets ? `<script id="wireBootstrap" type="application/json" nonce="${safeNonce}">${JSON.stringify({
        schemaVersion: 1, capability, accessBootstrap: accessBootstrap ?? null, renderer: browserAssets.renderer,
    }).replaceAll("<", "\\u003c")}</script>
<script nonce="${safeNonce}">try {
 const pending = JSON.parse(sessionStorage.getItem(${JSON.stringify(receiptKey)}));
 const boot = JSON.parse(document.getElementById("wireBootstrap").textContent);
 if (pending?.origin === location.origin && pending.targetRuntime && pending.targetRuntime === boot.accessBootstrap?.runtimeId) {
   document.getElementById("appUpdateFence").showModal();
 }
} catch { /* No readable restart receipt. The browser controller checks again when it mounts. */ }</script>
<script id="wireBrowserEntry" type="module" nonce="${safeNonce}" src="${browserAssets.entry.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;")}"></script>
<script nonce="${safeNonce}">document.getElementById("wireBrowserEntry").addEventListener("error", () => {
 const status = document.getElementById("loadingStatus"); status.textContent = "WIRE could not load its browser code. Check the local build and reload this panel.";
 status.setAttribute("role", "alert"); document.getElementById("loading").setAttribute("aria-busy", "false");
 if (document.getElementById("appUpdateFence").open) {
   document.getElementById("appUpdateActivity").hidden = true;
   document.getElementById("appUpdateFenceTitle").textContent = "Updated page unavailable";
   document.getElementById("appUpdateHint").textContent = "WIRE could not load the updated page. Reload this tab to check the restart.";
 }
});</script>`
        : `<script nonce="${safeNonce}">(${mountDashboardLayout.toString()})(document.querySelector(".analyze-dashboard"));</script>
<script nonce="${safeNonce}">(${mountEvidence.toString()})(${safeCapability},${createBoardTransport.toString()},evidenceTheme,${createReportDraft.toString()},${createEvidenceUX.toString()},${JSON.stringify(uxIcons).replaceAll("<", "\\u003c")},${mountThemeControl.toString()},${createTimeContext.toString()},${createServiceCategories.toString()},${createDimensionalCharts.toString()},${JSON.stringify(dimensionalIcons).replaceAll("<", "\\u003c")},mountNavigation,${createReportScope.toString()},${createSelectControls.toString()},${createInlineMetadata.toString()},${createControlHelp.toString()},${createRecordedResults.toString()},${createLiveState.toString()},${createDisclosureState.toString()},${createCollectionStatus.toString()},${createSessionJourney.toString()},${createReportJourney.toString()},${mountCollectionSettings.toString()},${createTextAccess.toString()},${createPeriodFlow.toString()},${createChatCopy.toString()},${mountDisplayTimeSettings.toString()},${createLocalSearch.toString()},${createSettingsNavigation.toString()},${createFreshActivity.toString()},${createPercentageCharts.toString()},${createRequestTiming.toString()},${mountRecorderDiagnostics.toString()},${createDeletionFlow.toString()},${mountDeletion.toString()},${features},${createPromptAuthorship.toString()},${createFilterState.toString()},${createAnalysisSlice.toString()},${createActivityProjection.toString()},${createRequestContext.toString()},${createCallInvestigation.toString()},${safeAccessBootstrap});</script>`}</body></html>`;
}
