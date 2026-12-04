import { searchFieldMarkup } from "./search-field.mjs";
import { sourceCollectionMarkup } from "./source-collection-settings.mjs";
import { cliSourceMarkup } from "./cli-source-settings.mjs";
import { upcomingSourceMarkup } from "./upcoming-source-settings.mjs";
import { currentPaletteSwatches, paletteGallery, palettePreview } from "./palette-gallery.mjs";
import { uxIcons } from "./ux-icons.mjs";
import { defaultField } from "./page-defaults.mjs";

function pageSettings(id, title, purpose, fields) {
    return `<section class="settings-section" data-settings-section="${id}" aria-labelledby="${id}SettingsTitle" hidden>
      <h2 id="${id}SettingsTitle" tabindex="-1">${title}</h2><p class="settings-intro">${purpose}</p>
      ${fields.map(key => defaultField(key, uxIcons)).join("")}</section>`;
}

function sourcePathField(id, label) {
    return `<div class="settings-field"><label for="${id}">${label}</label><div class="source-path-choice">
      <input id="${id}" type="text" autocomplete="off" spellcheck="false" aria-describedby="sourcePathsHelp approvalScope settingsMessage">
      <button type="button" id="${id}Browse" aria-label="Browse for ${label.toLowerCase()}" disabled>Browse</button></div></div>`;
}

export const settingsMarkup = `
<section id="settingsView" class="settings-view" aria-label="Settings" hidden>
  <p id="settingsRouteNotice" class="notice" role="status" hidden></p>
  <div class="settings-layout">
  <aside class="settings-rail" aria-label="Settings navigation">
  <div class="scoped-search settings-search">
    <label for="settingsSearch" class="visually-hidden">Search settings</label>
    ${searchFieldMarkup({ id: "settingsSearch", clearId: "clearSettingsSearch", placeholder: "Search settings" })}
    <p id="settingsSearchCount" class="search-count" role="status" hidden></p>
    <ul id="settingsSearchResults" class="settings-search-results" aria-label="Matching settings" hidden></ul>
  </div>
  <details id="settingsCategories" class="settings-categories" open><summary id="settingsCategorySummary">Category: Collection</summary><nav id="settingsCategoryNav" aria-label="Settings categories"></nav></details>
  </aside>
  <div class="settings-content">
  <p id="settingsMessage" class="notice" role="status" tabindex="-1" hidden></p>
  <a id="firstCollectionActivity" class="button-link" href="/" data-settings-link hidden>View activity</a>
  <p id="settingsConnectionError" class="notice error" role="alert" hidden></p>
  <button id="reloadSettings" type="button" hidden>Read current connection</button>
  <button id="settingsGeneralBack" type="button" class="quiet" hidden>${uxIcons.back} Back to General</button>
  <section class="settings-section" data-settings-section="general" aria-labelledby="generalTitle" hidden>
    <h2 id="generalTitle" tabindex="-1">General</h2>
    <div class="settings-task-row app-version-card"><img src="/favicon.svg" width="48" height="48" alt=""><div class="settings-row-copy"><h3 id="appUpdateVersion">WIRE</h3>
      <p id="appUpdateStatus" role="status">Reading update status…</p>
      <a id="availableReleaseNotes" class="navigation-action" hidden>What's new in this update ${uxIcons.forward}</a>
      </div>
      <div class="settings-actions app-version-actions"><button id="appUpdateCheck" type="button" disabled><span class="check-action-label">Check for updates</span><span class="check-action-pending" hidden><span class="update-spinner" aria-hidden="true"></span>Checking</span></button>
        <a id="appUpdateGuide" class="button-link" href="https://github.com/likamrat/wire/blob/main/docs/development.md#updating-wire" target="_blank" rel="noopener noreferrer" hidden>Update instructions</a>
        <button id="settingsAppUpdate" class="primary app-update-action" type="button" hidden>Update and restart</button>
        <a id="installedReleaseNotes" class="button-link release-notes-pill" hidden>Release notes</a></div>
    </div>
    <div class="settings-task-row" id="appUpdateAutoRow" hidden><div class="settings-row-copy"><h3><label for="appUpdateAuto">Automatically check for updates</label></h3>
      <p id="appUpdateAutoHelp">Check in the background. You can still check manually when this is off.</p></div>
      <label class="settings-switch"><input id="appUpdateAuto" type="checkbox" role="switch" aria-describedby="appUpdateAutoHelp" disabled><span class="switch-track" aria-hidden="true"><span class="switch-thumb"></span></span></label>
    </div>
    <section class="general-appearance" aria-labelledby="generalThemeTitle">
      <h3 id="generalThemeTitle">Current theme</h3>
      <a id="general-themes" class="settings-preference-link" href="/settings?section=themes" data-settings-link data-general-shortcut
        aria-labelledby="generalThemeAction" aria-describedby="generalThemeValue">
        ${palettePreview("petrol","light")}
        <span class="general-palette-summary"><span id="generalThemeValue"><strong id="generalPaletteName"></strong><span id="generalMode">Unavailable</span></span>
          ${currentPaletteSwatches}</span>
        <span class="preference-destination" id="generalThemeAction">Change theme ${uxIcons.disclosure}</span>
      </a>
    </section>
    <a id="general-regional" class="settings-preference-link" href="/settings?section=regional" data-settings-link data-general-shortcut>
      <span><strong>Time zone</strong><span id="generalTimeValue">Unavailable</span></span>
      <span class="preference-destination">Regional ${uxIcons.disclosure}</span>
    </a>
  </section>
  <article class="settings-section release-reader" data-settings-section="release-notes" aria-labelledby="releaseNotesHeading" hidden>
    <a id="releaseReaderBack" class="navigation-action" href="/settings" data-settings-link>${uxIcons.back} <span>General</span></a>
    <header><img src="/favicon.svg" width="32" height="32" alt=""><h2 id="releaseNotesHeading" tabindex="-1">What's new in WIRE</h2></header>
    <div class="release-meta"><div><strong id="releaseReaderVersion"></strong><span id="releaseReaderStatus" role="status"></span></div>
      <button type="button" class="primary app-update-action" id="releaseReaderApply" hidden>Update and restart</button></div>
    <div id="releaseNotesBody"></div>
    <a id="releaseReaderGitHub" class="navigation-action" target="_blank" rel="noopener noreferrer" hidden><span></span> ${uxIcons["doc-external"]}</a>
  </article>
  <section class="settings-section" data-settings-section="privacy" aria-labelledby="dataManagementTitle" hidden>
    <h2 id="dataManagementTitle" tabindex="-1">Privacy &amp; saved data</h2>
    <p class="settings-intro">Review what WIRE keeps on this device and what you can remove.</p>
    <section id="assessmentSetupTitle" class="settings-reply-row" aria-label="Recorded replies" tabindex="-1">
      <h3 class="settings-reply-fallback">Save Copilot replies locally</h3>
      <div id="assessmentSetup"><p>Loading response-saving settings.</p></div>
    </section>
    <div class="settings-task-row"><div class="settings-row-copy">
    <h3>Collected activity</h3>
    <p id="deleteActivityHelp">Delete WIRE’s copy of the activity for good. Your Copilot chats and saved reports stay.</p>
    </div>
    <button id="deleteActivity" type="button" class="danger" aria-describedby="deleteActivityHelp">Review deletion</button>
    </div>
    <div class="settings-task-row"><div class="settings-row-copy">
    <h3>Missing calls and results</h3>
    <p id="recollectActivityHelp">Read chosen chats again from your Copilot history to add calls and results WIRE missed. You see what WIRE finds before anything changes. Deleted activity and replies stay deleted.</p>
    <p id="recollectionUpdateStatus" role="status" aria-live="polite" hidden></p>
    </div><button id="recollectActivity" type="button" aria-describedby="recollectActivityHelp">Choose chats</button></div>
    <div class="settings-task-row"><div class="settings-row-copy"><h3>Saved reports</h3></div><a class="button-link quiet" href="/reports" data-settings-link>Open saved reports ${uxIcons.forward}</a></div>
  </section>
  <section class="settings-section" data-settings-section="themes" aria-labelledby="themesTitle" hidden>
    <h2 id="themesTitle" tabindex="-1">Themes</h2>
    <p class="settings-intro">Change how WIRE looks in this browser.</p>
    <div class="settings-task-row settings-theme-row"><div class="settings-row-copy">
      <h3>Appearance mode</h3><span id="settingsModeLabel"></span>
    </div><button id="settingsThemePreference" type="button" class="theme-trigger" aria-label="Use dark theme" aria-describedby="themeStorageNotice">Change theme</button></div>
    ${paletteGallery}
  </section>
  <section class="settings-section" data-settings-section="regional" aria-labelledby="regionalTitle" hidden>
    <h2 id="regionalTitle" tabindex="-1">Regional</h2>
    <p class="settings-intro">Choose how WIRE displays dates and groups activity into days.</p>
    <div class="settings-field settings-display-field display-time-field">
      <div class="settings-row-copy"><h3><label for="displayTimeZone">Time zone</label></h3><p>Saved reports keep their original time zone.</p></div>
      <select id="displayTimeZone" aria-describedby="displayTimeEffective displayTimeHelp timeZoneNotice"></select>
      <p id="displayTimeHelp" class="settings-help" hidden></p>
      <p id="displayTimeEffective" class="settings-help" role="status" hidden></p>
    </div>
  </section>
  <div id="collectionForm">
    <section class="settings-section" data-settings-section="connection" aria-labelledby="connectionTitle">
      <h2 id="connectionTitle" tabindex="-1">Sources</h2>
      <p class="settings-intro">What WIRE reads on this device, and how often.</p>
      <div class="settings-task-row settings-collection-state">
        <div class="settings-row-copy"><div class="collection-state-line"><h3 id="automaticCollectionTitle">Collection</h3><p id="connectionStatus" class="connection-status">Checking connection</p></div><p id="connectionSourceHelp" class="settings-help" hidden></p></div>
        <div class="collection-state-actions"><span id="settingsStatusLink" class="settings-status-link"><a class="button-link quiet" href="/collection-status" data-settings-link>Collection status ${uxIcons.forward}</a></span>
          <div id="approvedConnection" hidden><div class="settings-actions"><label class="settings-switch collection-run"><input id="pauseCollection" type="checkbox" role="switch" aria-label="Collection" aria-describedby="connectionStatus" disabled><span class="switch-track" aria-hidden="true"><span class="switch-thumb"></span></span></label><button id="collectNow" type="button" class="quiet" hidden disabled>Refresh</button></div></div></div>
      </div>
      <div id="settingsRefreshSlot"></div>
      <div id="microsoftConnectionHost" hidden></div>
      <div id="sourceFoldControls" class="source-list-heading">
        <h3 id="sourceListTitle">Local sources</h3>
        <button id="toggleAllSources" type="button" class="quiet" data-state="expanded">${uxIcons["collapse-sections"]}<span>Collapse all</span></button>
      </div>
      <section id="connectionSource" class="settings-group source-block" aria-labelledby="connectionSourceName">
        <div class="source-block-heading">
          <h3 class="source-block-title"><button id="connectionSourceToggle" type="button" class="source-toggle" aria-expanded="true" aria-controls="connectionSourceBody">
            <span class="source-toggle-chevron">${uxIcons.chevron}</span><span class="source-toggle-name">${uxIcons["source-github"]}<span id="connectionSourceName"><span id="connectionSourceTitle">GitHub Copilot app</span></span></span></button></h3>
          <p id="connectionSourceSummary" class="source-block-summary"></p>
        </div>
        <div id="connectionSourceBody" class="source-block-body">
        <div id="sourceEditor" class="source-editor">
          <p id="sourceSuggestion" class="settings-help" hidden></p>
          <div id="sourcePathFields" class="settings-preferences source-path-fields">
          ${sourcePathField("sourceDatabase", "Metadata database")}
          ${sourcePathField("sourceSessions", "Chat history folder")}
          </div>
          <p id="sourcePathsHelp" class="settings-help">Prompts are saved on this device. Replies stay off unless you turn them on in Privacy &amp; saved data.</p>
          <div id="sourceUsageRecordsRow" class="source-records">
            <div class="source-records-heading"><div class="source-records-title"><h4><label for="sourceUsageRecords">Token records</label></h4><span id="sourceUsageRecordsState" class="source-records-state"></span></div>
              <label class="settings-switch"><input id="sourceUsageRecords" type="checkbox" role="switch" aria-describedby="sourceUsageRecordsHelp sourceUsageRecordsState sourceUsageRecordsFacts approvalScope"><span class="switch-track" aria-hidden="true"><span class="switch-thumb"></span></span></label></div>
            <p id="sourceUsageRecordsHelp" class="source-cost-note">${uxIcons.info}<span><strong>Reading token records uses no tokens and costs nothing.</strong> WIRE reads counts Copilot already recorded to fill gaps in older chats.</span></p>
            <dl id="sourceUsageRecordsFacts" class="source-records-facts"><dt>Reads</dt><dd>Each call's model, token count, time and whether it came from a sub-agent</dd><dt>Prompts</dt><dd>WIRE uses prompts from this file to match calls but doesn't save them.</dd><dt>File</dt><dd><span id="sourceUsageRecordsFile"></span><span id="sourceUsageRecordsAccount"></span></dd></dl>
            <div id="tokenPermissionActions" class="settings-actions" hidden>
              <button id="approveUsageRecords" type="button" aria-describedby="sourceUsageRecordsFile">Approve token records</button>
              <button id="declineUsageRecords" type="button" class="quiet">Keep off</button>
            </div>
            <div id="usageCountRow" class="source-records-count" hidden><div class="settings-row-copy"><h4>Count tokens in chats already read</h4>
              <p id="usageCountHelp" class="settings-help">Nothing is saved until you confirm.</p>
              <p id="usageCountNotice" class="settings-help" role="status" hidden></p></div>
              <button id="countUsageRecords" type="button" aria-describedby="usageCountHelp usageCountNotice">Check chats</button></div>
          </div>
          <div id="chatStateChoices" class="source-records settings-chat-states">
            <div class="settings-task-row"><div class="settings-row-copy"><h4><label for="collectionArchivedChats">Include archived chats</label></h4>
              <p id="collectionArchivedChatsHelp" class="settings-help">Read chats you archived in the Copilot app like any other chat. Their activity shows as Archived chat. When this is off, WIRE skips them and hides what it already has from them.</p></div>
              <label class="settings-switch"><input id="collectionArchivedChats" type="checkbox" role="switch" aria-describedby="collectionArchivedChatsHelp"><span class="switch-track" aria-hidden="true"><span class="switch-thumb"></span></span></label></div>
            <div class="settings-task-row"><div class="settings-row-copy"><h4><label for="collectionDeletedChats">Include deleted chats</label></h4>
              <p id="collectionDeletedChatsHelp" class="settings-help">Show what WIRE collected from chats you later deleted in the Copilot app, marked Deleted chat. When this is off, it stays saved but hidden.</p></div>
              <label class="settings-switch"><input id="collectionDeletedChats" type="checkbox" role="switch" aria-describedby="collectionDeletedChatsHelp"><span class="switch-track" aria-hidden="true"><span class="switch-thumb"></span></span></label></div>
          </div>
        </div>
        </div>
      </section>
      ${cliSourceMarkup}
      ${upcomingSourceMarkup}
      <p id="registeredSourceNotice" hidden>Local Copilot source paths are not available in this runtime. <a href="/settings" data-settings-link>Open collection</a></p>
      <section id="connectionPreferences" class="settings-group" aria-labelledby="preferencesTitle">
      <h3 id="preferencesTitle" class="settings-subheading" tabindex="-1">Schedule</h3>
      <p id="preferencesHelp" class="settings-help" hidden></p>
      <div id="collectionPreferenceFields" class="settings-preferences">
        <div id="nativeCollectionSourceField" class="settings-field" hidden><label for="nativeCollectionSurfaces">Microsoft sources</label><select id="nativeCollectionSurfaces" disabled></select></div>
        <div class="settings-field"><label for="collectionWindow">History to include</label><select id="collectionWindow"><option value="7">7 days</option><option value="30" selected>30 days</option><option value="90">90 days</option><option value="120">120 days</option></select></div>
        <div class="settings-field"><label for="collectionCadence">Check frequency</label><select id="collectionCadence"><option value="5" selected>Every 5 seconds</option><option value="15">Every 15 seconds</option><option value="30">Every 30 seconds</option><option value="60">Every 60 seconds</option></select></div>
      </div>
      <div id="preferenceActions" class="settings-actions"><button id="saveCollection" type="button" data-update-edit class="primary" disabled>Save preferences</button><button id="cancelPreferences" type="button" class="quiet" disabled>Cancel changes</button></div>
      <p id="settingsDraftStatus" class="settings-help" role="status"></p>
      </section>
      <section id="sourceCommit" class="source-commit" aria-labelledby="sourceCommitTitle" hidden>
        <h3 id="sourceCommitTitle" tabindex="-1">What changes</h3>
        <ul id="approvalScope" class="source-impact"></ul>
        <p id="sourceChangeImpact" class="settings-help" role="status"></p>
        <div id="sourceDraftStatusSlot"></div>
        <div class="settings-actions"><button id="connectCollection" type="button" class="primary">Approve source and start collection</button><button id="cancelSource" type="button" class="quiet">Cancel</button></div>
        <p id="firstCollectionWait" class="settings-help" hidden>The first read may take a few minutes.</p>
      </section>
      ${sourceCollectionMarkup}
      <dialog id="usageCountDialog" class="deletion-dialog decision-frame" aria-labelledby="usageCountTitle" aria-describedby="usageCountBoundary">
        <div class="delete-heading"><span id="usageCountIcon" class="delete-warning-icon" aria-hidden="true"></span><h2 id="usageCountTitle">Count tokens in chats already read</h2></div>
        <div class="decision-body">
          <p id="usageCountBoundary">WIRE checks saved interactions that have no token total against Copilot's token records for the same chats. Checking doesn't save anything.</p>
          <p id="usageCountTarget" class="settings-help" hidden></p>
          <section id="usageCountPreviewResult" hidden><h3 id="usageCountSummary"></h3><p id="usageCountRefused"></p><ul id="usageCountReasons"></ul><p id="usageCountCli" class="settings-help" hidden></p>
            <details id="usageCountCalls" hidden><summary>View model calls</summary><ol></ol></details>
            <p id="usageCountKept" class="settings-help">Confirming adds these totals only. Totals already counted, prompts, replies, saved reports and Copilot's files stay as they are. The check expires after two minutes.</p></section>
          <p id="usageCountStatus" class="decision-status" role="status" aria-live="polite" aria-atomic="true" tabindex="-1"></p>
        </div>
        <div class="delete-actions"><button id="usageCountClose" type="button">Cancel</button><button id="usageCountRetry" type="button" data-decision-action="check" hidden>Check again</button><button id="usageCountContinue" type="button" data-decision-action="check" hidden>Read next part</button><button id="usageCountCheck" type="button" data-decision-action="check" hidden>Check result</button><button id="usageCountConfirm" type="button" data-decision-action="commit" hidden>Count tokens</button></div>
      </dialog>
    </section>
  </div>
  ${pageSettings("analyze", "Analyze", "Arrange your homepage and choose the defaults for Analyze.", ["analyzeLayout", "analyzeRange", "analyzeSort", "guideStart", "cardHideDuration"])}
  ${pageSettings("trends", "Trends", "Set the chart Trends opens by default.", ["trendChart"])}
  ${pageSettings("reports", "Reports", "Set defaults for new reports. Existing drafts and saved files stay as they are.", ["reportFormats", "reportPeriod"])}
  ${pageSettings("compare", "Compare", "Set the default period length for new comparisons.", ["compareDays"])}
  </div>
  </div>
</section>
<section id="collectionStatusView" class="collection-status-view" aria-label="Collection status" hidden>
  <div class="settings-section collection-health">
    <div id="collectionStrip" class="collection-status-details" aria-label="Local collection">
      <div class="collection-health-heading"><h2 id="collectionStatus">Checking history</h2><a id="collectionStatusAction" class="button-link" data-settings-link hidden></a></div>
      <p id="collectionStatusGuidance">Reading collection status.</p>
    </div>
    <p id="settingsDiagnosticError" class="notice error" role="alert" hidden></p>
    <p id="collectionTimes" class="muted"><span id="collectionChecked"></span><span id="collectionNewActivity"></span></p>
    <p id="collectionCoverageCounts"></p>
    <p id="collectionCoveragePending" class="settings-help" hidden></p>
    <div class="collection-status-actions"><a id="collectionSourceLink" href="/settings?section=connection&setting=source-paths" data-settings-link>Sources</a><a id="collectionHistoryLink" href="/settings?section=connection&setting=history-window" data-settings-link>Schedule</a><a href="/" data-settings-link>Go to Analyze</a></div>
  </div>
  <section id="collectionIssues" class="collection-issues settings-section" aria-labelledby="collectionIssuesTitle">
    <h2 id="collectionIssuesTitle" tabindex="-1">Chat history</h2>
    <p id="collectionIssueLabel"></p>
    <div id="collectionIssuesBody" class="collection-issues-body">
      <p id="collectionIssueCounts" class="muted"></p><p id="collectionIssueImpact"></p>
      <div class="scoped-search"><label for="issueSearch">Find a chat with gaps</label>${searchFieldMarkup({ id: "issueSearch", clearId: "clearIssueSearch", describedBy: "issueSearchHelp" })}<p id="issueSearchHelp" class="settings-help">Search all affected chat names, projects, IDs and reasons. No prompts or source paths.</p><p id="issueSearchCount" class="search-count" role="status"></p></div>
      <p id="collectionIssuesMessage" role="status" hidden></p><div id="collectionIssueGroups"></div>
      <p class="settings-help">Each chat appears under one primary reason; other limits may overlap. History gaps are not failed Work IQ or Graph requests.</p>
    </div>
  </section>
  <details id="collectionSetup" class="settings-advanced"><summary>Technical details</summary>
      <p class="settings-help">A check with no new activity is normal. It does not establish complete history or mean that a Work IQ request failed.</p>
      <dl class="settings-diagnostics"><dt>Last local check</dt><dd id="collectionExactCheck"></dd><dt>Last new evidence</dt><dd id="collectionExactNew"></dd><dt>Check frequency</dt><dd id="collectionExactTimes"></dd></dl>
      <div id="collectionDiagnostics"></div>
      <div id="collectionEvidenceDetails"></div>
    </details>
  <details id="recorderDiagnostics" class="settings-advanced"><summary>Optional network diagnostic</summary>
    <p id="recorderPurpose" hidden>Test the HTTP recorder, not collection. Sends one public request to Microsoft Graph and saves the result locally.</p>
    <p id="recorderEffect" class="settings-help" hidden>GET graph.microsoft.com/v1.0/$metadata, without credentials, saved response body or retries. This cannot verify Work IQ or access to workplace data.</p>
    <button id="recordBtn" type="button" aria-describedby="recorderPurpose recorderEffect recorderStatus" hidden disabled>Test HTTP recorder</button>
    <p id="recorderStatus" role="status" aria-live="polite" aria-atomic="true" tabindex="-1">Open to read the last saved diagnostic.</p>
    <p id="recorderEvidence" class="settings-help" hidden></p>
    <p id="recorderStorageWarning" class="notice error" role="status" hidden></p>
    <a id="recorderResultLink" class="text-link" href="/" hidden>View HTTP recorder evidence</a>
  </details>
</section>`;

// Display preferences are browser-local and never enter collection configuration.
export function mountDisplayTimeSettings({ time, onChange }) {
    const $ = id => document.getElementById(id), key = "workiq-evidence.time-zone";
    let preference = null, warning = "", choicesKey = "", current, busy = false, stale = false;
    function accept(value) {
        try {
            preference = value === null ? null : time.zone(value);
            warning = "";
        } catch {
            preference = null;
            warning = "Saved time zone is invalid or unavailable. Device default is being used. Choose a listed zone to replace it.";
        }
    }
    try { accept(localStorage.getItem(key)); }
    catch { warning = "Time zone preference cannot be read in this browser. Device default is being used."; }
    function resolve() { return time.resolve(preference); }
    function receive(context, state = {}) {
        current = context;
        busy = Boolean(state.busy);
        stale = Boolean(state.stale);
        const device = time.detect(), signature = JSON.stringify([device.timeZone, preference]);
        if (signature !== choicesKey) {
            const select = $("displayTimeZone"), automatic = document.createElement("option");
            automatic.value = "";
            automatic.textContent = `Device default (${time.label(device)})`;
            select.replaceChildren(automatic);
            try {
                const choices = time.zoneChoices(device, preference);
                for (const entry of choices.zones) {
                    const option = document.createElement("option");
                    option.value = entry.timeZone;
                    option.textContent = entry.label;
                    select.append(option);
                }
                $("displayTimeHelp").textContent = choices.available
                    ? ""
                    : "This browser cannot provide the full time zone list. Device default, UTC and any saved valid choice remain available.";
            } catch {
                warning = "The browser's time zone list is unavailable. Device default remains available.";
                $("displayTimeHelp").textContent = warning;
                if (preference) {
                    const option = document.createElement("option");
                    option.value = preference; option.textContent = preference; select.append(option);
                }
            }
            $("displayTimeHelp").hidden = !$("displayTimeHelp").textContent;
            choicesKey = signature;
        }
        $("displayTimeZone").value = preference ?? "";
        $("displayTimeZone").disabled = busy;
        const changingZone = context.timeZone !== resolve().timeZone;
        $("generalTimeValue").textContent = changingZone ? `Still using ${time.label(context)}`
            : preference === null && !context.timeZoneFallback ? `Device default (${time.displayLabel(context)})` : time.label(context);
        $("displayTimeEffective").textContent = changingZone && stale
            ? `The selected zone has not loaded. Still using ${time.label(context)}; retry the view update.`
            : changingZone && state.pending ? `Updating time zone. Still using ${time.label(context)}.` : "";
        $("displayTimeEffective").hidden = !$("displayTimeEffective").textContent;
    }
    $("displayTimeZone").addEventListener("change", () => {
        if (busy) return;
        try { preference = $("displayTimeZone").value === "" ? null : time.zone($("displayTimeZone").value); }
        catch {
            warning = "Choose a valid, available time zone from the list. The current view is unchanged.";
            receive(current, { busy, stale });
            onChange();
            return;
        }
        try {
            if (preference === null) localStorage.removeItem(key);
            else localStorage.setItem(key, preference);
            warning = "";
        } catch { warning = "Time zone could not be saved. This choice applies to this panel only until reload."; }
        onChange();
    });
    window.addEventListener("storage", event => {
        if (event.key !== key && event.key !== null) return;
        accept(event.key === null ? null : event.newValue);
        onChange();
    });
    receive(resolve());
    return { resolve, receive, warning: () => warning };
}

// Serialized into the local shell. Polls update status, never the in-progress form.
export function mountCollectionSettings({ api, ux, write, read, invalidate, onDraftChange, collectionStatus, createNativeConfigurationState, sourceCollection, onCommitted, validBookmark }) {
    if (typeof api?.publicationToken !== "function" || typeof api?.isCurrent !== "function") {
        throw new TypeError("Collection Settings requires the shared publication interface.");
    }
    const $ = id => document.getElementById(id);
    // GitHub Copilot CLI sources are peers of the app in Sources. Each is approved, paused and removed on its own,
    // and every one of those changes goes through the same confirmation.
    function mountCliSources({ ux, act, guard, latest, available, message, onExpand, pickPath, globalPaused = () => false, readFailed = () => false,
        configuring = () => false, unconfirmed = () => false }) {
        const CLI = [
            { origin: "cli-windows", key: "cliWindows", name: "GitHub Copilot CLI (Windows)" },
            { origin: "cli-wsl", key: "cliWsl", name: "GitHub Copilot CLI (WSL)" },
        ];
        const $ = id => document.getElementById(id);
        const expanded = new Map(CLI.map(source => [source.origin, false]));
        const drafts = new Map();
        let pending = null, changing = null, unsettled = null;
        // A confirmed change marks its own source until WIRE answers; a lost answer stays marked as unconfirmed.
        function change(origin, label, run) {
            changing = { origin, label };
            Promise.resolve(run()).finally(() => {
                unsettled = unconfirmed() ? origin : null;
                changing = null; onExpand();
            });
        }
        const pendingFor = origin => changing?.origin === origin && configuring() ? changing.label : "";
        const unsettledFor = origin => !pendingFor(origin) && unsettled === origin && unconfirmed();
        function stateText(node, text, busy) {
            if (node.dataset.text === text && node.dataset.busy === String(busy)) return;
            node.dataset.text = text; node.dataset.busy = String(busy);
            const spinner = document.createElement("span");
            spinner.className = "update-spinner"; spinner.setAttribute("aria-hidden", "true");
            node.replaceChildren(...(busy ? [spinner] : []), text);
        }
        // The waiting line under a changing source's heading; it also tells assistive technology what started.
        function waitLine(host, name, label) {
            let line = host.querySelector(":scope > .source-wait");
            if (!line) {
                line = document.createElement("p");
                line.className = "source-wait"; line.setAttribute("role", "status");
                host.append(line);
            }
            const text = label ? `${label} ${name}.` : "";
            if (line.dataset.text === text) return;
            line.dataset.text = text;
            if (!label) { line.replaceChildren(); return; }
            const spoken = document.createElement("span");
            spoken.className = "visually-hidden"; spoken.textContent = `${text} `;
            line.replaceChildren(spoken, "This may take a few seconds.");
        }
        const dialog = $("sourceChangeDialog");
        const entry = origin => latest()?.config?.cliSources?.[origin] ?? null;
        const state = origin => latest()?.sources?.[origin] ?? null;
        function draft(source) {
            const saved = entry(source.origin), status = state(source.origin);
            return drafts.get(source.origin) ?? { sessionRoot: saved?.sessionRoot ?? status?.detected?.sessionRoot ?? "" };
        }
        function command(change) {
            const config = latest().config, cliSources = {};
            for (const source of CLI) {
                const saved = config.cliSources?.[source.origin];
                if (saved) cliSources[source.origin] = { sessionRoot: saved.sessionRoot, paused: saved.paused === true };
            }
            const appPaused = change(cliSources) ?? config.appPaused === true;
            return { appDbPath: config.appDbPath, sessionRoot: config.sessionRoot, approved: true, enabled: config.enabled,
                windowDays: config.windowDays, pollSeconds: config.pollSeconds, appPaused, cliSources, ...guard() };
        }
        function confirm({ title, body, scope = [], confirmLabel, declineLabel = "Cancel", risk = "widen", declined, run }) {
            if (dialog.open || !available()) return;
            $("sourceChangeIcon").replaceChildren(ux.icon(risk === "widen" ? "change-widen" : risk === "narrow" ? "change-narrow" : "change-info"));
            $("sourceChangeTitle").textContent = title;
            $("sourceChangeBody").textContent = body;
            $("sourceChangeScope").replaceChildren(...scope.map(([icon, text]) => {
                const item = document.createElement("li");
                item.append(ux.icon(icon));
                const copy = document.createElement("span"); copy.textContent = text; item.append(copy);
                return item;
            }));
            $("sourceChangeConfirm").textContent = confirmLabel;
            $("sourceChangeDecline").textContent = declineLabel;
            dialog.dataset.decisionKind = risk === "narrow" ? "destructive" : "consent";
            pending = { run, declined };
            dialog.showModal();
            $("sourceChangeDecline").focus();
        }
        $("sourceChangeConfirm").addEventListener("click", () => {
            const work = pending; pending = null; dialog.close();
            work?.run();
        });
        $("sourceChangeDecline").addEventListener("click", () => dialog.close());
        dialog.addEventListener("close", () => {
            const work = pending; pending = null;
            if (work) message(work.declined ?? "Nothing changed.");
        });
        function approve(source) {
            const next = draft(source), saved = entry(source.origin);
            const changed = saved && saved.sessionRoot !== next.sessionRoot;
            const scope = [
                ["change-widen", `Read chats in ${next.sessionRoot}`],
                ["change-info", "Keep prompts on this device. Replies stay off unless you turn them on."],
                ["change-info", "Your other sources keep collecting."],
            ];
            confirm({
                title: saved ? `Save changes to ${source.name}?` : `Approve ${source.name}?`,
                body: saved ? changed ? "WIRE starts reading this folder from the beginning. Activity already collected stays." : "WIRE applies this change to this source only."
                    : "WIRE starts reading this source. It reads nothing until you approve.",
                scope, confirmLabel: saved ? "Save changes" : "Approve", declineLabel: saved ? "Cancel" : "Don't approve",
                declined: saved ? "Nothing changed." : `${source.name} not approved. WIRE didn't read anything from it.`,
                run: () => change(source.origin, saved ? "Saving" : "Connecting", () => act("/api/collection/configure", command(cli => {
                    cli[source.origin] = { sessionRoot: next.sessionRoot, paused: saved?.paused === true };
                }), () => {
                    drafts.delete(source.origin);
                    return saved ? `${source.name} updated.` : `${source.name} approved.`;
                })),
            });
        }
        function setPaused(origin, name, paused) {
            confirm({
                title: `${paused ? "Pause" : "Resume"} ${name}?`,
                body: paused ? "WIRE stops reading this source. Activity already collected stays, and other sources keep collecting."
                    : "WIRE starts reading this source again, including anything new since it was paused.",
                confirmLabel: paused ? "Pause" : "Resume", risk: paused ? "info" : "widen",
                run: () => change(origin, paused ? "Pausing" : "Resuming", () => act("/api/collection/configure", command(cli => {
                    if (origin === "app") return paused;
                    cli[origin] = { ...cli[origin], paused };
                    return undefined;
                }), `${name} ${paused ? "paused" : "resumed"}.`)),
            });
        }
        function remove(source) {
            confirm({
                title: `Remove ${source.name}?`,
                body: "WIRE stops reading this source and forgets its approval. Activity already collected stays until you delete it in Privacy & saved data.",
                confirmLabel: "Remove source", risk: "narrow",
                run: () => change(source.origin, "Removing", () => act("/api/collection/configure", command(cli => { delete cli[source.origin]; return undefined; }), `${source.name} removed.`)),
            });
        }
        // Showing or hiding deleted CLI chats changes only what WIRE shows; nothing new is read and nothing is removed.
        function setDeletedChats(source, shown) {
            confirm({
                title: `${shown ? "Show" : "Hide"} deleted chats from ${source.name}?`,
                body: shown ? "Activity WIRE already has from chats you deleted in the CLI shows as Deleted chat. Nothing new is read."
                    : "Their activity stays saved and comes back when you turn this on again.",
                confirmLabel: shown ? "Show deleted chats" : "Hide deleted chats", risk: "info",
                run: () => change(source.origin, "Saving", () => act("/api/collection/configure", command(cli => {
                    cli[source.origin] = { ...cli[source.origin], deletedChats: shown };
                    return undefined;
                }), `${source.name}: deleted chats ${shown ? "shown" : "hidden"}.`)),
            });
        }
        for (const source of CLI) {
            const key = source.key;
            $(`${key}SourceToggle`).addEventListener("click", () => {
                expanded.set(source.origin, !expanded.get(source.origin)); onExpand();
            });
            $(`${key}Sessions`).addEventListener("input", () => {
                drafts.set(source.origin, { ...draft(source), sessionRoot: $(`${key}Sessions`).value.trim() }); paintSource(source);
            });
            $(`${key}Approve`).addEventListener("click", () => approve(source));
            $(`${key}Cancel`).addEventListener("click", () => { drafts.delete(source.origin); paintSource(source); ux.restoreFocus($(`${key}Sessions`)); });
            $(`${key}Remove`).addEventListener("click", () => remove(source));
            $(`${key}DeletedChats`).addEventListener("click", event => {
                event.preventDefault();
                setDeletedChats(source, entry(source.origin)?.deletedChats !== true);
            });
            $(`${key}SessionsBrowse`).addEventListener("click", async () => {
                const button = $(`${key}SessionsBrowse`);
                if (button.disabled) return;
                button.disabled = true;
                try {
                    const result = (await pickPath("sessionRoot"))?.path;
                    if (typeof result === "string" && result) {
                        $(`${key}Sessions`).value = result;
                        $(`${key}Sessions`).dispatchEvent(new Event("input", { bubbles: true }));
                    }
                } catch (error) { message(error.message, true); }
                finally { button.disabled = !available(); }
            });
        }
        // An approved source's heading shows whether WIRE is reading it and a switch for this source alone.
        // The switch moves only after its change is confirmed and saved.
        function runControl(host, origin, name, enabled, paused, problem) {
            let control = host.querySelector(":scope > .source-run");
            const pendingLabel = pendingFor(origin);
            waitLine(host, name, pendingLabel);
            if (!enabled) { control?.remove(); return; }
            if (!control) {
                control = document.createElement("label");
                control.className = "settings-switch source-run";
                const text = document.createElement("span"), input = document.createElement("input"), track = document.createElement("span"), thumb = document.createElement("span");
                text.className = "source-run-state"; text.id = `${origin}RunState`;
                input.type = "checkbox"; input.setAttribute("role", "switch"); input.setAttribute("aria-describedby", text.id);
                track.className = "switch-track"; track.setAttribute("aria-hidden", "true"); thumb.className = "switch-thumb"; track.append(thumb);
                control.append(text, input, track);
                control.addEventListener("click", event => event.stopPropagation());
                input.addEventListener("click", event => {
                    event.preventDefault();
                    setPaused(control.dataset.origin, control.dataset.name, control.dataset.paused !== "true");
                });
                host.append(control);
            }
            // Running needs a connected collector; a failed read shows the last state WIRE knew, not a current one.
            // A change in flight shows what WIRE is doing; the switch and the saved state wait for its answer.
            const known = paused ? "Paused" : globalPaused() ? "Collection paused" : problem || (latest()?.error ? "Connection issue"
                : latest()?.connected ? state(origin)?.state === "pending" ? "Starting" : "Running" : "Checking connection");
            const settled = readFailed() ? `Last known: ${known}` : known;
            const shown = pendingLabel || (unsettledFor(origin) ? "Change unconfirmed" : settled);
            control.dataset.origin = origin; control.dataset.name = name; control.dataset.paused = String(paused);
            control.dataset.state = pendingLabel ? "pending" : shown === "Running" ? "running"
                : !readFailed() && shown === settled && (paused || globalPaused()) ? "paused" : "attention";
            control.setAttribute("aria-busy", String(Boolean(pendingLabel)));
            stateText(control.querySelector(".source-run-state"), shown, Boolean(pendingLabel));
            const input = control.querySelector("input");
            input.checked = !paused;
            input.setAttribute("aria-label", name);
            input.disabled = !available();
        }
        // A found source that isn't approved offers one next step: open its box at the approval.
        function connectControl(host, source, show) {
            let control = host.querySelector(":scope > .source-connect");
            if (!show) { control?.remove(); return; }
            if (!control) {
                control = document.createElement("button");
                control.type = "button"; control.className = "source-connect"; control.textContent = "Connect";
                control.setAttribute("aria-label", `Connect ${source.name}`);
                control.addEventListener("click", event => {
                    event.stopPropagation();
                    expanded.set(source.origin, true); onExpand();
                    ux.restoreFocus($(`${source.key}Approve`));
                });
                host.append(control);
            }
            control.disabled = latest()?.config?.approved !== true;
        }
        function summary(source, status, saved) {
            if (saved) return "";
            return status?.detected === null ? "Checking this device" : status?.detected?.available ? "Not connected" : "Not found on this device";
        }
        function problem(status) {
            return status?.state === "not-running" ? "WSL isn't running" : status?.state === "app-list-incomplete" ? "Waiting for the app's chat list"
                : status?.state === "unavailable" ? "Folder unavailable" : "";
        }
        function paintSource(source) {
            const key = source.key, status = state(source.origin), saved = entry(source.origin), next = draft(source);
            const open = expanded.get(source.origin), canAct = available();
            $(`${key}SourceToggle`).setAttribute("aria-expanded", String(open));
            $(`${key}SourceBody`).hidden = !open;
            const pendingLabel = pendingFor(source.origin);
            const summaryText = saved ? "" : pendingLabel || (unsettledFor(source.origin) ? "Change unconfirmed" : summary(source, status, saved));
            stateText($(`${key}SourceSummary`), summaryText, Boolean(pendingLabel) && !saved);
            $(`${key}SourceSummary`).dataset.state = pendingLabel && !saved ? "pending" : "";
            $(`${key}SourceSummary`).hidden = !summaryText;
            $(`${key}SourceMissing`).hidden = Boolean(saved || status?.detected?.available || status?.detected === null);
            if (document.activeElement !== $(`${key}Sessions`)) $(`${key}Sessions`).value = next.sessionRoot;
            $(`${key}Sessions`).disabled = !canAct;
            $(`${key}SessionsBrowse`).disabled = !canAct || typeof pickPath !== "function";
            const changed = Boolean(saved) && next.sessionRoot !== saved.sessionRoot;
            $(`${key}Approve`).hidden = Boolean(saved) && !changed;
            $(`${key}Approve`).textContent = saved ? "Save changes" : "Approve source";
            $(`${key}Approve`).disabled = !canAct || !next.sessionRoot;
            const reason = latest()?.config?.approved !== true ? "Approve the GitHub Copilot app first." : !next.sessionRoot ? "Enter the chat history folder." : "";
            ux.tooltip($(`${key}Approve`), $(`${key}Approve`).disabled ? reason : "");
            ux.explainDisabled?.($(`${key}Approve`), $(`${key}Approve`).disabled ? reason : "", { compact: true });
            $(`${key}Cancel`).hidden = !changed;
            $(`${key}Remove`).hidden = !saved || changed;
            $(`${key}Remove`).disabled = !canAct;
            // Counted tokens live in Analyze; Sources links to this source's activity there only when some is kept.
            $(`${key}Tokens`).hidden = !(status?.interactions > 0);
            $(`${key}ChatStates`).hidden = !saved;
            $(`${key}DeletedChats`).checked = saved?.deletedChats === true;
            $(`${key}DeletedChats`).disabled = !canAct;
            const heading = $(`${key}Source`).querySelector(".source-block-heading");
            runControl(heading, source.origin, source.name, Boolean(saved), saved?.paused === true, problem(status));
            connectControl(heading, source, !saved && status?.detected?.available === true && !open && !pendingLabel);
        }
        // A collapsed box is one target: a click anywhere on it expands it.
        for (const box of document.querySelectorAll("#connectionSource, [data-cli-source]")) box.addEventListener("click", event => {
            const toggle = box.querySelector(".source-toggle");
            if (toggle.getAttribute("aria-expanded") === "false" && !event.target.closest("button, a, input, label")) toggle.click();
        });
        return {
            paint() {
                const approved = latest()?.config?.approved === true;
                for (const source of CLI) {
                    $(`${source.key}Source`).hidden = !latest();
                    if (latest()) paintSource(source);
                }
                const app = latest()?.config;
                runControl($("connectionSource").querySelector(".source-block-heading"), "app", "GitHub Copilot app", approved, app?.appPaused === true,
                    problem(state("app")));
            },
            anyExpanded: () => [...expanded.values()].some(Boolean),
            changing: () => Boolean(changing && configuring()),
            setExpanded(value) { for (const source of CLI) expanded.set(source.origin, value); },
            expand(origin) { if (expanded.get(origin) === false) { expanded.set(origin, true); onExpand(); } },
            hasDraft: () => drafts.size > 0,
            reveal(origin) {
                if (!expanded.has(origin)) return;
                expanded.set(origin, true); onExpand();
                const source = CLI.find(item => item.origin === origin);
                $(`${source.key}Source`).scrollIntoView({ block: "nearest" });
                ux.restoreFocus($(`${source.key}SourceToggle`));
            },
        };
    }
    // An approval to read token records holds only while the collector says it still names this file and account.
    const grantedRecords = status => status?.config?.usageRecords === true && status.usageRecords !== "approval-changed";
    const usageRecordsFile = database => database.replace(/[^\\/]*$/, "session-store.db");
    const fields = ["sourceDatabase", "sourceSessions", "sourceUsageRecords", "collectionWindow", "collectionCadence", "collectionArchivedChats", "collectionDeletedChats"];
    const pathFields = [["sourceDatabase", "appDbPath"], ["sourceSessions", "sessionRoot"]];
    const nativeConfiguration = typeof createNativeConfigurationState === "function" ? createNativeConfigurationState() : null;
    const nativeView = () => nativeConfiguration?.view(api.accessState?.().state);
    const sourceView = () => sourceCollection?.controlsActive ? sourceCollection.view(api.accessState()) : null;
    const legacyWindows = [...$("collectionWindow").options].map(option => option.cloneNode(true));
    let nativeWindows = false, nativeGesture = null;
    const explanations = new Map();
    let latest, baseline, initialized = false, busy = false, stale = false, uncertain = false, readError = "", pendingAction = "", checking = false, visibleSection, visibleSetting;
    let sharedRecovery = false, recoveryHidden = true;
    let guidedReview = false, reviewReturn = null, firstApprovalConfirmed = false, sourceExpanded = true;
    let picker = null, cliSources = null;
    function closePicker() { picker?.abort(); picker = null; }
    const publicationCurrent = token => token !== null && token !== undefined
        && typeof token.then !== "function" && api.isCurrent(token) === true;
    let withdrawn = !publicationCurrent(api.publicationToken()), epoch = 0, safeDraft = null, pendingOperation = null, revokedWrite = false;
    const capture = () => ({ token: api.publicationToken(), epoch });
    const current = stamp => !withdrawn && stamp.epoch === epoch && publicationCurrent(stamp.token);
    function delivered(token) {
        if (token === undefined) throw new TypeError("Collection Settings delivery requires its publication token.");
        return current({ token, epoch });
    }
    const collectionSwitch = $("pauseCollection").closest("label");
    function paintCollectionSwitch(on, name) {
        $("pauseCollection").checked = on;
        $("pauseCollection").setAttribute("aria-label", name);
    }    function native(status = latest) {
        if (status?.nativeControl === undefined) return null;
        if (typeof collectionStatus?.native !== "function" || typeof collectionStatus.page !== "function") {
            throw new TypeError("Microsoft read controls require the shared collection status presentation.");
        }
        return collectionStatus.native(status);
    }
    function version(status) { return native(status)?.revision ?? status?.configVersion ?? JSON.stringify(status?.config ?? null); }
    function values() {
        return { appDbPath: $("sourceDatabase").value.trim(), sessionRoot: $("sourceSessions").value.trim(),
            usageRecords: $("sourceUsageRecords").checked,
            windowDays: Number($("collectionWindow").value), pollSeconds: Number($("collectionCadence").value),
            archivedChats: $("collectionArchivedChats").checked, deletedChats: $("collectionDeletedChats").checked };
    }
    function sourceValues(status) {
        const source = status?.config || status?.suggestedSource;
        return { appDbPath: source?.appDbPath || "", sessionRoot: source?.sessionRoot || "",
            usageRecords: status?.config?.approved !== true || grantedRecords(status),
            windowDays: source?.windowDays ?? 30, pollSeconds: source?.pollSeconds ?? 5,
            archivedChats: status?.config?.archivedChats === true, deletedChats: status?.config?.deletedChats === true };
    }
    function dirty() { return initialized && (native() ? Boolean(nativeView()?.dirty)
        : JSON.stringify(values()) !== JSON.stringify(sourceValues(baseline))); }
    function windowOptions(isNative) {
        if (nativeWindows === isNative) return;
        nativeWindows = isNative;
        $("collectionWindow").replaceChildren(...(isNative ? Array.from({ length: 90 }, (_, index) => {
            const option = document.createElement("option"), days = index + 1;
            option.value = String(days); option.textContent = `${days} ${days === 1 ? "day" : "days"}`; return option;
        }) : legacyWindows.map(option => option.cloneNode(true))));
    }
    function syncNativeValues() {
        const configuration = nativeView();
        windowOptions(Boolean(configuration?.present));
        for (const id of ["sourceDatabase", "sourceSessions", "collectionCadence"]) { $(id).value = ""; clearAttribute($(id), "value"); }
        if (!$("nativeCollectionSurfaces").options.length) {
            for (const [value, label] of [["chat,cowork", "Chat and Cowork"], ["chat", "Chat"], ["cowork", "Cowork"]]) {
                const option = document.createElement("option"); option.value = value; option.textContent = label;
                $("nativeCollectionSurfaces").append(option);
            }
        }
        $("nativeCollectionSurfaces").value = configuration?.values?.surfaces.join(",") ?? "";
        $("collectionWindow").value = configuration?.values ? String(configuration.values.windowDays) : "";
    }
    function clearText(element) {
        const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
        while (walker.nextNode()) walker.currentNode.data = "";
    }
    function clearAttribute(element, name) {
        const attribute = element.getAttributeNode(name);
        if (attribute) { attribute.value = ""; element.removeAttribute(name); }
    }
    function setText(id, text) {
        const element = $(id);
        if (element.textContent !== text) { clearText(element); element.textContent = text; }
    }
    function hideRecovery(value) {
        recoveryHidden = value;
        $("reloadSettings").hidden = value || sharedRecovery && !uncertain;
    }
    function message(text, error = false, origin = visibleSection) {
        if (!current(capture())) return;
        if (!error && !uncertain && origin !== visibleSection) text = "";
        setText("settingsMessage", text);
        $("settingsMessage").className = "notice" + (error ? " error" : "");
        $("settingsMessage").setAttribute("role", error ? "alert" : "status");
        $("settingsMessage").hidden = !text;
    }
    const inConfiguration = () => visibleSection === "connection";
    function reset() {
        baseline = latest;
        guidedReview = false;
        if (native()) {
            nativeConfiguration?.cancel(); syncNativeValues();
            initialized = true; stale = false;
            return;
        }
        windowOptions(false);
        const next = sourceValues(latest);
        for (const [id, key] of [["sourceDatabase", "appDbPath"], ["sourceSessions", "sessionRoot"], ["collectionWindow", "windowDays"], ["collectionCadence", "pollSeconds"]]) $(id).value = String(next[key]);
        $("sourceUsageRecords").checked = next.usageRecords;
        $("collectionArchivedChats").checked = next.archivedChats;
        $("collectionDeletedChats").checked = next.deletedChats;
        $("sourceDatabase").classList.remove("settings-target");
        initialized = true; stale = false;
    }
    function paintNative(control) {
        const stamp = capture();
        if (!current(stamp)) return;
        const working = busy || checking, state = collectionStatus.page(latest), saved = collectionStatus.persistence(latest);
        const allowed = control.enabled ? control.canPause : control.canResume;
        const reason = working ? "Wait for the current Microsoft read setting to finish."
            : uncertain || readError ? "Read the current connection before another change."
            : !control.retained ? "Current WIRE access is required."
            : !allowed ? control.connected ? "This Microsoft read action is not available."
                : "Microsoft reads cannot resume while the connection is unavailable." : "";
        for (const id of ["sourceFoldControls", "sourceCommit",
            "connectionPreferences", "preferenceActions", "collectNow"]) $(id).hidden = true;
        $("approvedConnection").hidden = false;
        collectionSwitch.hidden = false;
        for (const id of fields.concat(["collectNow", "connectCollection", "saveCollection", "cancelPreferences", "cancelSource"])) $(id).disabled = true;
        for (const id of ["sourceUsageRecordsFile", "sourceUsageRecordsAccount", "sourceUsageRecordsState", "connectionSourceSummary", "sourceChangeImpact",
            "sourceSuggestion", "settingsDraftStatus"]) setText(id, "");
        $("approvalScope").replaceChildren();
        if ($("settingsDraftStatus").parentElement !== $("connectionPreferences")) $("connectionPreferences").append($("settingsDraftStatus"));
        setText("connectionSourceTitle", "Microsoft 365 activity");
        $("connectionSource").hidden = true;
        for (const id of ["cliWindowsSource", "cliWslSource"]) $(id).hidden = true;
        $("registeredSourceNotice").hidden = false;
        setText("connectionSourceHelp", "");
        $("connectionSourceHelp").hidden = true;
        setText("connectionStatus", readError ? "Last known: " + state.label : state.label);
        paintCollectionSwitch(control.enabled, "Microsoft reads");
        $("pauseCollection").disabled = working || uncertain || Boolean(readError) || !control.retained || !allowed;
        setText("settingsConnectionError", readError ? "Microsoft settings could not be read." : "");
        $("settingsConnectionError").hidden = !readError || !inConfiguration();
        hideRecovery(!uncertain && (!readError || !inConfiguration()));
        $("reloadSettings").disabled = working;
        explanations.set("pauseCollection", reason);
        explanations.set("collectNow", saved ? working ? "Update in progress."
            : uncertain || readError ? "Read current settings."
            : collectionStatus.persistenceReason(latest) || (saved.actions.includes("collect-now")
                ? "" : "Collection unavailable.")
            : "Collection unavailable.");
        ux.tooltip($("pauseCollection"), reason);
        if (!current(stamp)) return;
        ux.explainDisabled($("pauseCollection"), reason, { compact: true });
        if (!current(stamp)) return;
        ux.tooltip($("reloadSettings"), working ? reason : "");
        if (!current(stamp)) return;
        ux.explainDisabled($("reloadSettings"), working ? reason : "", { compact: true });
        if (!current(stamp)) return;
        ux.pending($("settingsDraftStatus"), false);
        if (!current(stamp)) return;
        paintNativeConfiguration(control, stamp);
    }
    function paintNativeConfiguration(control, stamp) {
        const configuration = nativeView(), present = configuration?.present === true;
        $("nativeCollectionSourceField").hidden = !present;
        $("nativeCollectionSurfaces").disabled = true;
        $("collectionCadence").closest(".settings-field").hidden = true;
        if (!present) { onDraftChange(false); return; }
        const working = busy || checking;
        const blocker = {
            NATIVE_CONFIGURATION_ACCOUNT_REQUIRED: "Connect Microsoft 365 first.",
            NATIVE_CONFIGURATION_IDENTITY_REQUIRED: "Connect Microsoft 365 first.",
            NATIVE_CONFIGURATION_ACCESS_UNAVAILABLE: "Microsoft access is required.",
        };
        const reason = working ? "Update in progress."
            : uncertain || readError || configuration.needsRead ? "Read current settings."
            : configuration.stale ? "Settings changed. Cancel edits to reload."
            : configuration.blockers.length ? blocker[configuration.blockers[0]]
            : configuration.validation || "";
        $("connectionPreferences").hidden = $("preferenceActions").hidden = false;
        setText("preferencesTitle", "Microsoft collection");
        setText("preferencesHelp", configuration.intent === "enable" ? "Save prompts, replies and tool activity locally. Microsoft may cache activity during sign-in."
            : configuration.values?.windowDays < latest?.nativePersistence?.configuration?.settings.windowDays ? "Saved activity is kept." : "");
        $("preferencesHelp").hidden = !$("preferencesHelp").textContent;
        setText("saveCollection", configuration.intent === "enable" ? "Enable Microsoft collection" : "Save Microsoft preferences");
        if (configuration.intent === "enable" && !readError && !collectionStatus.persistence(latest)?.configured) {
            setText("connectionStatus", "Not enabled");
        }
        $("saveCollection").disabled = working || uncertain || Boolean(readError) || !configuration.canSubmit;
        $("cancelPreferences").disabled = working || !(configuration.dirty || configuration.stale);
        $("nativeCollectionSurfaces").disabled = $("collectionWindow").disabled =
            working || uncertain || Boolean(readError) || !configuration.canEdit;
        collectionSwitch.hidden = configuration.intent === "enable";
        if (configuration.dirty || configuration.stale) {
            $("pauseCollection").disabled = true;
            const hold = reason || "Save or cancel your Microsoft preferences before another collection action.";
            explanations.set("pauseCollection", hold); explanations.set("collectNow", hold);
            ux.tooltip($("pauseCollection"), hold);
            if (!current(stamp)) return;
            ux.explainDisabled($("pauseCollection"), hold, { compact: true });
            if (!current(stamp)) return;
        }
        const guidance = configuration.stale ? "Settings changed. Cancel edits to reload."
            : uncertain ? "Change unconfirmed."
            : working ? "Saving..." : configuration.validation || (configuration.dirty ? "Unsaved changes." : "");
        setText("settingsDraftStatus", guidance); $("settingsDraftStatus").hidden = !guidance;
        hideRecovery(!uncertain && !readError && !configuration.needsRead);
        $("reloadSettings").disabled = working;
        explanations.set("saveCollection", reason);
        explanations.set("nativeCollectionSurfaces", reason);
        explanations.set("collectionWindow", reason);
        for (const id of ["saveCollection", "cancelPreferences"]) {
            const help = id === "saveCollection" ? explanations.get(id)
                : working ? reason : "";
            ux.tooltip($(id), $(id).disabled ? help : "");
            if (!current(stamp)) return;
            ux.explainDisabled($(id), help, { compact: true });
            if (!current(stamp)) return;
        }
        ux.pending($("settingsDraftStatus"), working);
        if (current(stamp)) onDraftChange(configuration.dirty || configuration.stale);
    }
    function paint() {
        if (!current(capture())) return;
        const sources = sourceView();
        if (sources && !sources.current && initialized) readError ||= "Collection settings could not be read.";
        const control = native();
        paintCount();
        if (control) { paintNative(control); return; }
        $("nativeCollectionSourceField").hidden = true;
        $("nativeCollectionSurfaces").disabled = true;
        $("collectionCadence").closest(".settings-field").hidden = false;
        collectionSwitch.hidden = sourceCollection?.copilotOnly && sources?.status?.global.paused === true;
        setText("preferencesTitle", "Schedule");
        setText("preferencesHelp", "");
        $("preferencesHelp").hidden = !$("preferencesHelp").textContent;
        setText("saveCollection", "Save preferences");
        const approved = latest?.config?.approved === true, changed = dirty(), working = busy || checking || picker !== null;
        setText("connectionSourceTitle", "GitHub Copilot app");
        setText("connectionSourceHelp", "");
        $("connectionSourceHelp").hidden = true;
        const next = values();
        const pathsChanged = approved && (next.appDbPath !== baseline?.config?.appDbPath || next.sessionRoot !== baseline?.config?.sessionRoot);
        const offered = baseline?.usageRecordsReview === true && !pathsChanged;
        const recordsChanged = next.usageRecords !== sourceValues(baseline).usageRecords;
        const sourceChanged = pathsChanged || recordsChanged;
        const recordsOnly = approved && recordsChanged && !pathsChanged;
        $("approvedConnection").hidden = !approved;
        $("connectionSource").hidden = false;
        $("registeredSourceNotice").hidden = true;
        $("sourceFoldControls").hidden = false;
        $("connectionSourceBody").hidden = !sourceExpanded;
        $("connectionSourceToggle").setAttribute("aria-expanded", String(sourceExpanded));
        const anyExpanded = sourceExpanded || Boolean(approved && cliSources?.anyExpanded());
        const bulkState = anyExpanded ? "expanded" : "collapsed";
        if ($("toggleAllSources").dataset.state !== bulkState) {
            const label = document.createElement("span");
            label.textContent = anyExpanded ? "Collapse all" : "Expand all";
            $("toggleAllSources").replaceChildren(ux.icon(anyExpanded ? "collapse-sections" : "expand-sections"), label);
            $("toggleAllSources").dataset.state = bulkState;
        }
        // A source switch or CLI change shows its wait in that source's heading, not in the app's review.
        const pendingConfigure = busy && pendingAction === "/api/collection/configure" && !cliSources?.changing();
        $("sourceCommit").hidden = approved && !changed && !stale && !uncertain && (!pendingConfigure || offered);
        $("firstCollectionWait").hidden = approved || uncertain || Boolean(readError);
        $("firstCollectionActivity").hidden = visibleSection !== "connection" || !firstApprovalConfirmed || !approved || uncertain || Boolean(readError);
        $("connectionPreferences").hidden = false;
        if ($("settingsDraftStatus").parentElement !== $("sourceDraftStatusSlot")) $("sourceDraftStatusSlot").append($("settingsDraftStatus"));
        const connectionState = !latest ? "Checking connection" : !approved ? "Not connected" : latest.error ? "Connection issue"
            : !latest.config.enabled || sourceCollection?.copilotOnly && sources?.status?.global.paused ? "Paused"
            : latest.connected ? "Running" : "Checking connection";
        setText("connectionStatus", readError ? latest ? `Last known: ${connectionState}` : "Status unavailable" : connectionState);
        setText("settingsConnectionError", readError ? "Collection settings could not be read." : "");
        $("settingsConnectionError").hidden = !readError || !inConfiguration();
        const recordsStopped = approved && latest.usageRecords === "approval-changed" && !next.usageRecords;
        const recordsState = offered ? "Off until you approve"
            : recordsChanged && initialized && approved ? "Changed" : recordsStopped ? "Stopped: the Copilot account or path changed"
            : approved ? grantedRecords(latest) ? "On" : "Off" : "";
        setText("sourceUsageRecordsState", latest ? recordsState : "");
        $("sourceUsageRecordsState").dataset.state = recordsState === "On" ? "on" : recordsState === "Changed" ? "changed" : recordsStopped ? "attention" : "off";
        setText("sourceUsageRecordsFile", next.appDbPath ? usageRecordsFile(next.appDbPath) : "");
        const grantAccount = grantedRecords(latest) && !pathsChanged ? latest.config.usageRecordsGrant?.account : "";
        setText("sourceUsageRecordsAccount", grantAccount ? ` · ${grantAccount}` : "");
        const sourcePartChanged = initialized && (pathsChanged || recordsChanged
            || next.archivedChats !== sourceValues(baseline).archivedChats || next.deletedChats !== sourceValues(baseline).deletedChats);
        setText("connectionSourceSummary", !latest ? "" : !approved ? "Not connected" : !sourceExpanded && sourcePartChanged ? "Unsaved changes" : "");
        $("connectionSourceSummary").hidden = !$("connectionSourceSummary").textContent;
        setText("sourceChangeImpact", stale ? "Settings changed. Cancel edits to reload."
            : uncertain ? "Change unconfirmed."
            : pendingConfigure ? approved ? "Saving..." : "Checking the source and starting collection..." : "");
        $("sourceChangeImpact").hidden = !$("sourceChangeImpact").textContent;
        setText("sourceSuggestion", !approved && latest?.suggestedSource?.error ? latest.suggestedSource.error : "");
        $("sourceSuggestion").hidden = !$("sourceSuggestion").textContent;
        setText("sourceCommitTitle", approved ? "What changes" : "What approving allows");
        const items = latest && initialized ? changeItems(approved, pathsChanged, recordsChanged) : [];
        paintImpact(items);
        const widens = items.some(item => item.risk === "widen");
        $("sourceCommit").dataset.risk = widens ? "widen" : "";
        setText("connectCollection", approved ? sourceChanged ? recordsOnly ? next.usageRecords ? "Approve token records" : "Stop reading token records"
            : "Approve and switch source" : "Save preferences" : "Approve source and start collection");
        $("connectCollection").dataset.intent = approved && !sourceChanged ? "save-preferences" : "approve-source";
        $("connectCollection").dataset.risk = widens ? "widen" : "";
        $("connectCollection").classList.toggle("primary", !widens);
        paintCollectionSwitch(latest?.config?.enabled === true, "Collection");
        for (const id of fields) $(id).disabled = working || !initialized;
        for (const id of ["collectNow", "pauseCollection"]) $(id).disabled = !approved || working || uncertain || readError || stale || changed;
        $("connectCollection").disabled = working || uncertain || readError || stale || !next.appDbPath || !next.sessionRoot || (approved && !changed);
        $("saveCollection").disabled = true;
        if (sources) {
            $("connectCollection").disabled ||= !sources.actions.github.includes("configure");
            $("pauseCollection").disabled ||= !sources.actions.github.includes("set-interval");
            $("collectNow").disabled ||= !sources.actions.github.includes("collect-now");
        }
        const canSelect = initialized && !working && !uncertain && !readError && !stale
            && (!sources || sources.actions.github.includes("configure"));
        for (const [id] of pathFields) $(id + "Browse").disabled = !canSelect;
        $("sourceUsageRecords").closest("label").hidden = offered;
        $("sourceUsageRecords").disabled ||= offered;
        $("tokenPermissionActions").hidden = !offered;
        for (const id of ["approveUsageRecords", "declineUsageRecords"]) $(id).disabled = !canSelect || changed;
        $("preferenceActions").hidden = true;
        $("cancelPreferences").disabled = true;
        $("cancelSource").disabled = working || approved && !changed && !stale;
        hideRecovery(!uncertain && (!readError || !inConfiguration()));
        $("reloadSettings").disabled = working;
        const progress = revokedWrite && busy ? "Earlier change pending."
            : busy && !["/api/collection/now", "/api/collection/status"].includes(pendingAction) ? "Saving..." : "Checking...";
        const blocked = working ? progress
            : uncertain || readError ? "Read current settings."
            : stale ? "Cancel edits to reload."
            : changed ? "Save or cancel your changes first."
            : "Approve a source first.";
        for (const id of ["pauseCollection", "collectNow", "connectCollection", "cancelSource", "reloadSettings"]) {
            const control = $(id);
            let reason = blocked;
            if (control.disabled) {
                if (id === "cancelSource") reason = working ? progress : "";
                else if (!busy && !uncertain && !readError && !stale && id === "connectCollection") reason = !next.appDbPath || !next.sessionRoot
                    ? "Enter both source paths."
                    : "";
            }
            if (id !== "collectNow") {
                ux.tooltip(control, control.disabled ? reason : "");
                ux.explainDisabled(control, control.disabled ? reason : "", { compact: true });
            }
            explanations.set(id, control.disabled ? reason : "");
        }
        explanations.set("saveCollection", explanations.get("connectCollection"));
        explanations.set("sourceDatabase", working || uncertain || readError || stale ? blocked
            : "");
        setText("settingsDraftStatus", "");
        $("settingsDraftStatus").hidden = true;
        ux.pending($("settingsDraftStatus"), false);
        ux.pending($("sourceChangeImpact"), pendingConfigure);
        cliSources?.paint();
        onDraftChange(Boolean(safeDraft?.changed) || changed || Boolean(cliSources?.hasDraft()));
    }
    // What the current draft would change, read from the draft and the last confirmed settings.
    function changeItems(approved, pathsChanged, recordsChanged) {
        const next = values(), saved = baseline?.config ?? {}, items = [];
        const records = () => ({ risk: "widen", title: "Read token records", tag: "Reads more",
            text: `${usageRecordsFile(next.appDbPath)}. WIRE won't save prompts from this file. It won't recount unchanged chats unless you choose to count them.` });
        if (!approved) {
            items.push({ risk: "widen", title: "Read your Copilot chats", tag: "Reads more", text: "Prompts are saved on this device. Replies stay off." });
            if (next.usageRecords) items.push(records());
            if (next.archivedChats) items.push({ risk: "widen", title: "Include archived chats", tag: "Reads more", text: "Archived chats are read too and show as Archived chat." });
            items.push({ risk: "schedule", title: "Start collecting", text: `Last ${next.windowDays} days, then every ${next.pollSeconds} seconds.` });
            return items;
        }
        if (pathsChanged) items.push({ risk: "widen", title: "Switch source", tag: "Reads more",
            changes: [next.appDbPath !== saved.appDbPath && ["Database", saved.appDbPath, next.appDbPath],
                next.sessionRoot !== saved.sessionRoot && ["Chat history", saved.sessionRoot, next.sessionRoot]].filter(Boolean),
            text: "Saved activity stays." + (grantedRecords(baseline) && !next.usageRecords ? " Token records stop until you approve them again." : "") });
        if (next.usageRecords && (pathsChanged || recordsChanged)) items.push(records());
        else if (recordsChanged && !pathsChanged) items.push({ risk: "narrow", title: "Stop reading token records", tag: "Reads less", text: "Counted totals stay." });
        if (next.windowDays !== saved.windowDays) items.push({ risk: "schedule", title: next.windowDays > saved.windowDays ? "Read more history" : "Read less history",
            changes: [["History", `${saved.windowDays} days`, `${next.windowDays} days`]], text: next.windowDays < saved.windowDays ? "Saved activity stays." : "" });
        if (next.pollSeconds !== saved.pollSeconds) items.push({ risk: "schedule", title: next.pollSeconds < saved.pollSeconds ? "Check more often" : "Check less often",
            changes: [["Frequency", `Every ${saved.pollSeconds} seconds`, `Every ${next.pollSeconds} seconds`]] });
        if (next.archivedChats !== (saved.archivedChats === true)) items.push(next.archivedChats
            ? { risk: "widen", title: "Include archived chats", tag: "Reads more", text: `WIRE reads archived chats from the last ${next.windowDays} days and shows them as Archived chat.` }
            : { risk: "narrow", title: "Hide archived chats", tag: "Reads less", text: "WIRE stops reading them. What it already has stays saved." });
        if (next.deletedChats !== (saved.deletedChats === true)) items.push(next.deletedChats
            ? { risk: "info", title: "Show deleted chats", text: "Activity WIRE already has from them shows as Deleted chat. Nothing new is read." }
            : { risk: "info", title: "Hide deleted chats", text: "Their activity stays saved." });
        if (items.length && latest?.config?.enabled === false) items.push({ risk: "info", title: "Collection stays paused" });
        return items;
    }
    function paintImpact(items) {
        const list = $("approvalScope"), signature = JSON.stringify(items);
        if (list.dataset.signature === signature) return;
        clearText(list);
        list.dataset.signature = signature;
        list.replaceChildren(...items.map(item => {
            const row = document.createElement("li"), body = document.createElement("div"), title = document.createElement("strong");
            row.dataset.risk = item.risk;
            title.textContent = item.title;
            body.append(title);
            if (item.tag) { const tag = document.createElement("span"); tag.className = "source-impact-tag"; tag.textContent = ` · ${item.tag}`; body.append(tag); }
            for (const [name, was, now] of item.changes ?? []) {
                const change = document.createElement("div"), before = document.createElement("del"), after = document.createElement("span");
                change.className = "source-impact-change"; before.textContent = was; after.textContent = now;
                change.append(`${name}: `, before, " → ", after);
                body.append(change);
            }
            if (item.text) { const text = document.createElement("div"); text.textContent = item.text; body.append(text); }
            row.append(ux.icon(`change-${item.risk}`), body);
            return row;
        }));
        list.hidden = !items.length;
    }
    function receive(status, token) {
        if (!delivered(token)) return false;
        const control = native(status);
        const saved = collectionStatus?.persistence?.(status), previousSaved = collectionStatus?.persistence?.(latest);
        if (saved && previousSaved?.accountRef === saved.accountRef && previousSaved.generation === saved.generation
            && previousSaved.revision > saved.revision) return false;
        if (control && native()?.revision > control.revision) return false;
        if (status.nativeConfigurationOffer !== undefined && (!control || !nativeConfiguration || typeof api.accessState !== "function")) {
            throw new TypeError("Microsoft collection configuration requires its native Settings interface.");
        }
        if (nativeConfiguration && !nativeConfiguration.receive(control ? status.nativeConfigurationOffer : undefined)) return false;
        readError = "";
        latest = status;
        if (control) {
            safeDraft = null; baseline = latest; syncNativeValues();
            initialized = true; stale = false;
        }
        else if (safeDraft) {
            const saved = safeDraft;
            reset();
            if (saved.changed) {
                $("collectionWindow").value = saved.window;
                $("collectionCadence").value = saved.cadence;
            }
            safeDraft = null;
        } else if (!initialized || (!dirty() && !busy && !uncertain)) reset();
        else if (version(status) !== version(baseline)) stale = true;
        if (revokedWrite && uncertain) message(busy
            ? "The earlier settings change is still pending. No action was replayed."
            : "The earlier settings change is unconfirmed. Read the current connection before another change. No action was replayed.", true);
        paint();
        return delivered(token);
    }
    function cancel() {
        const stamp = capture();
        if (!current(stamp) || busy) return;
        closePicker();
        const returnToOrigin = reviewReturn;
        reviewReturn = null;
        const next = values(), saved = sourceValues(baseline);
        const changedControl = next.appDbPath !== saved.appDbPath ? "sourceDatabase" : next.sessionRoot !== saved.sessionRoot ? "sourceSessions"
            : next.usageRecords !== saved.usageRecords ? "sourceUsageRecords" : next.archivedChats !== saved.archivedChats ? "collectionArchivedChats"
            : next.deletedChats !== saved.deletedChats ? "collectionDeletedChats" : next.pollSeconds !== saved.pollSeconds ? "collectionCadence-control" : "collectionWindow-control";
        reset();
        message(uncertain ? "Earlier change unconfirmed. Read current connection." : "");
        paint();
        if (!current(stamp)) return;
        let target = visibleSection !== "connection" ? document.querySelector("[data-settings-section]:not([hidden]) h2")
            : nativeView()?.present ? $("nativeCollectionSurfaces-control")
            : $("connectionSourceBody").contains($(changedControl)) && !sourceExpanded ? $("connectionSourceToggle") : $(changedControl);
        ux.restoreFocus(target?.disabled ? target.closest(".ux-disabled-help") : target);
        if (current(stamp) && !uncertain) returnToOrigin?.();
    }
    async function act(endpoint, input, success) {
        const stamp = capture();
        if (!current(stamp) || busy || uncertain || readError || stale) return;
        const origin = visibleSection;
        const operation = { kind: "write", dispatched: false };
        pendingOperation = operation;
        busy = true; pendingAction = endpoint;
        try {
            message("");
            if (!current(stamp)) return;
            if (!(native() && endpoint === "/api/collection/enabled")) invalidate();
            if (!current(stamp)) return;
            paint();
            if (!current(stamp)) return;
            operation.dispatched = true;
            const request = write(endpoint, input);
            input = null;
            const status = await request;
            if (!current(stamp)) { uncertain = true; revokedWrite = true; return; }
            const updated = native(status);
            if (updated && native()?.revision > updated.revision) {
                throw new Error("Microsoft read settings changed again. Read the current connection.");
            }
            latest = status;
            reset();
            message(typeof success === "function" ? success(latest) : success, false, origin);
        } catch (error) {
            const refused = endpoint === "/api/collection/configure" && error.configuration === "not-saved" && current(stamp);
            if (operation.dispatched && !refused) uncertain = true;
            if (!current(stamp)) { revokedWrite ||= operation.dispatched; return; }
            const detail = error.reason === "runtime_unavailable" ? "WIRE is not responding."
                : error.reason === "invalid_response" ? "The response could not be read."
                : error.reason === "wire_access_stale" ? "WIRE access changed." : error.message;
            message(detail + (refused ? " Settings were not saved." : operation.dispatched ? " Change unconfirmed." : " Change not started."), true);
        } finally {
            input = null; success = null;
            if (pendingOperation === operation) {
                pendingOperation = null; busy = false; pendingAction = "";
            }
            if (current(stamp)) {
                paint();
                if (current(stamp)) $("settingsMessage").focus({ preventScroll: true });
            }
        }
    }
    function guard() {
        return latest?.configVersion !== undefined ? { expectedConfigVersion: baseline.configVersion } : {};
    }
    function configure(reviewingSource, tokenChoice) {
        if (!current(capture()) || !initialized || busy || stale || uncertain) return;
        const oneTimeChoice = typeof tokenChoice === "boolean";
        if (oneTimeChoice) {
            if (!inConfiguration() || !sourceExpanded || picker || !canReviewSource() || !baseline?.usageRecordsReview || dirty()) return;
        } else if (reviewingSource ? $("connectCollection").disabled : $("saveCollection").disabled) return;
        if (native()) {
            const configuration = nativeView();
            if (reviewingSource || !configuration?.canSubmit) {
                message("Read current Microsoft settings before saving.", true); paint(); return;
            }
            const command = nativeConfiguration.command(api.accessState().state);
            const gesture = nativeGesture;
            nativeGesture = null;
            if (gesture && (!current(gesture.stamp) || JSON.stringify(gesture.command) !== JSON.stringify(command))) {
                message("Microsoft settings changed before activation. Review current settings and try again.", true);
                paint(); return;
            }
            const paused = collectionStatus.persistence(latest)?.configuration?.settings.paused;
            if (command.intent === "save" && typeof paused !== "boolean") {
                message("The committed Microsoft collection state is unavailable. Read current Settings.", true); return;
            }
            act("/api/collection/configure", command, status => {
                const saved = collectionStatus.persistence(status), result = saved?.configuration;
                if (!saved?.configured || !result || result.settings.windowDays !== command.windowDays
                    || JSON.stringify([...result.surfaces].sort()) !== JSON.stringify([...command.surfaces].sort())
                    || result.settings.paused !== (command.intent === "enable" ? false : paused)) {
                    throw new Error("The Microsoft settings change was not confirmed.");
                }
                return command.intent === "enable" ? "Microsoft collection enabled." : "Preferences saved.";
            });
            return;
        }
        const next = values();
        if (oneTimeChoice) next.usageRecords = tokenChoice;
        const pathsDiffer = next.appDbPath !== baseline?.config?.appDbPath || next.sessionRoot !== baseline?.config?.sessionRoot;
        const recordsDiffer = oneTimeChoice || next.usageRecords !== grantedRecords(baseline);
        const sourceDiffers = pathsDiffer || recordsDiffer;
        const sourceApproval = reviewingSource && (baseline?.config?.approved !== true || sourceDiffers);
        if (!sourceApproval && sourceDiffers) {
            message("Changed source paths require fresh approval. Review the source before connecting.", true); return;
        }
        const firstApproval = baseline.config?.approved !== true;
        const recordsOnly = !firstApproval && next.appDbPath === baseline.config.appDbPath && next.sessionRoot === baseline.config.sessionRoot;
        // Persist a reviewed Off too. Never send a suggested On with an unrelated preference save.
        const { usageRecords, ...paths } = next;
        const confirmRecords = firstApproval || recordsDiffer || (pathsDiffer && usageRecords);
        const records = confirmRecords ? { usageRecords } : {};
        act("/api/collection/configure", { ...paths, ...records, approved: true, enabled: baseline.config?.enabled ?? true, ...guard() }, saved => {
            firstApprovalConfirmed = firstApproval;
            reviewReturn = null;
            // First connection keeps the source when WIRE can't identify the Copilot account; the saved state says so.
            if (firstApproval && usageRecords && !grantedRecords(saved)) return "Source connected. Token records are off because WIRE couldn't identify the Copilot account.";
            return !sourceApproval ? "Preferences saved." : !recordsOnly ? "Source approved."
                : usageRecords ? "Token records approved." : oneTimeChoice ? "Token records will stay off." : "Token records turned off.";
        });
    }
    $("collectionForm").addEventListener("submit", event => event.preventDefault());
    $("approveUsageRecords").addEventListener("click", () => configure(true, true));
    $("declineUsageRecords").addEventListener("click", () => configure(true, false));
    for (const id of [...fields, "nativeCollectionSurfaces"]) $(id).addEventListener("input", () => {
        if (!current(capture())) return;
        if (native() && nativeView()?.present && ["nativeCollectionSurfaces", "collectionWindow"].includes(id)) {
            nativeConfiguration.edit({ surfaces: $("nativeCollectionSurfaces").value.split(",").filter(Boolean),
                windowDays: Number($("collectionWindow").value) });
        }
        // Token records are approved for one database location; a changed path asks again.
        if (pathFields.some(([input]) => id === input) && baseline?.config?.approved === true) {
            if (baseline.usageRecordsReview || values().appDbPath !== baseline.config.appDbPath || values().sessionRoot !== baseline.config.sessionRoot) $("sourceUsageRecords").checked = false;
        }
        message(""); paint();
    });
    const canReviewSource = () => current(capture()) && Boolean(latest) && initialized && !native() && !busy && !checking && !uncertain && !readError
        && (!sourceView() || sourceView().actions.github.includes("configure"));
    cliSources = mountCliSources({ ux, act, guard, latest: () => latest,
        globalPaused: () => latest?.config?.enabled === false || Boolean(sourceCollection?.copilotOnly && sourceView()?.status?.global.paused),
        readFailed: () => Boolean(readError),
        configuring: () => busy && pendingAction === "/api/collection/configure",
        unconfirmed: () => uncertain,
        available: () => canReviewSource() && !stale && !dirty() && latest?.config?.approved === true,
        message: (text, error) => { message(text, error); paint(); },
        pickPath: field => api("/api/collection/pick-path", { field }), onExpand: () => paint() });
    for (const [id, field] of pathFields) $(id + "Browse").addEventListener("click", async () => {
        const button = $(id + "Browse"), stamp = capture();
        if (button.disabled || !inConfiguration() || !sourceExpanded || !canReviewSource() || stale || picker) return;
        const before = $(id).value, revision = version(baseline);
        const dialog = picker = new AbortController();
        const stillEditing = () => picker === dialog && current(stamp) && canReviewSource() && !stale
            && version(latest) === revision && inConfiguration() && sourceExpanded && $(id).value === before;
        paint();
        try {
            const result = await api("/api/collection/pick-path", { field }, { signal: dialog.signal });
            if (!stillEditing()) return;
            if (!result || result.path !== null && typeof result.path !== "string") throw new Error("The picker returned no usable path. Enter the path directly.");
            if (result.path !== null && result.path !== before) {
                $(id).value = result.path;
                $(id).dispatchEvent(new Event("input", { bubbles: true }));
            }
        } catch (error) {
            if (stillEditing()) message(error.message, true);
        } finally {
            if (picker === dialog) {
                picker = null;
                if (current(stamp)) { paint(); if (inConfiguration() && sourceExpanded && !button.disabled) button.focus({ preventScroll: true }); }
            }
        }
    });
    // First connection opens the same draft; Cancel then returns to where the person started.
    function openSourceReview({ onCancel } = {}) {
        const stamp = capture();
        if (!canReviewSource() || dirty()) return false;
        guidedReview = typeof onCancel === "function";
        reviewReturn = onCancel ?? null;
        firstApprovalConfirmed = false;
        sourceExpanded = true;
        message(""); paint();
        if (current(stamp)) (latest?.suggestedSource?.error ? $("sourceDatabase") : $("connectionSourceToggle")).focus();
        return current(stamp);
    }
    function setSourceExpanded(value, focusId) {
        if (!current(capture()) || sourceExpanded === value) return;
        if (!value) closePicker();
        sourceExpanded = value; paint();
        const target = $(focusId);
        ux.restoreFocus(target && !target.disabled ? target : $("connectionSourceToggle"));
    }
    $("connectionSourceToggle").addEventListener("click", () => setSourceExpanded(!sourceExpanded, "connectionSourceToggle"));
    $("toggleAllSources").addEventListener("click", () => {
        const expand = $("toggleAllSources").dataset.state !== "expanded";
        cliSources?.setExpanded(expand);
        if (sourceExpanded !== expand) setSourceExpanded(expand, "toggleAllSources");
        else paint();
    });
    $("cancelSource").addEventListener("click", cancel);
    $("cancelPreferences").addEventListener("click", cancel);
    $("connectCollection").addEventListener("click", () => configure(true));
    const captureNativeGesture = () => {
        if (!nativeView()?.present) return;
        const stamp = capture();
        nativeGesture = { stamp, command: current(stamp) && nativeView().canSubmit
            ? nativeConfiguration.command(api.accessState().state) : null };
    };
    $("saveCollection").addEventListener("pointerdown", event => { if (event.button === 0) captureNativeGesture(); });
    $("saveCollection").addEventListener("keydown", event => {
        if (["Enter", " "].includes(event.key) && !event.repeat) captureNativeGesture();
    });
    $("saveCollection").addEventListener("click", () => configure(false));
    // The switch shows the last confirmed setting; it moves when the saved change is read back.
    $("pauseCollection").addEventListener("click", event => {
        event.preventDefault();
        if (!current(capture()) || $("pauseCollection").disabled) return;
        const control = native();
        if (control) {
            const enabled = !control.enabled;
            act("/api/collection/enabled", { enabled, expectedNativeRevision: control.revision }, status => {
                const updated = native(status);
                if (!updated || updated.enabled !== enabled) throw new Error("The Microsoft read change was not confirmed.");
                return enabled ? "Microsoft reads resumed." : "Microsoft reads paused.";
            });
            return;
        }
        act("/api/collection/enabled", { enabled: !latest.config.enabled, ...guard() }, latest.config.enabled ? "Collection paused." : "Collection resumed.");
    });
    $("collectNow").addEventListener("click", () => {
        if (current(capture()) && !$("collectNow").disabled) $("checkActivity").click();
    });
    $("reloadSettings").addEventListener("click", async () => {
        const stamp = capture();
        if (!current(stamp) || busy) return;
        const origin = visibleSection;
        const wasUncertain = uncertain;
        const recoveringNative = uncertain && nativeView()?.present === true;
        const operation = { kind: "read" };
        pendingOperation = operation;
        busy = true; pendingAction = "/api/collection/status";
        try {
            paint();
            if (!current(stamp)) return;
            const status = await read();
            if (!current(stamp)) return;
            uncertain = false; revokedWrite = false;
            receive(status, stamp.token);
            if (!current(stamp)) return;
            if (recoveringNative && nativeView()?.present) {
                reset();
            }
            message(wasUncertain ? "Current settings shown; earlier change unconfirmed." : "", false, origin);
        } catch (error) {
            if (!current(stamp)) return;
            if (readError && !uncertain) readError = error.message;
            else message("Current settings could not be read.", true);
        }
        finally {
            if (pendingOperation === operation) {
                pendingOperation = null; busy = false; pendingAction = "";
            }
            if (current(stamp)) paint();
        }
    });
    // Count tokens in chats already read: a read-only check, then a separate confirmation of exactly what it found.
    // Helpers stay inside this function because the standalone Settings page serializes only its body.
    const countKey = "workiq-evidence.usage-count-operation", chatKey = "workiq-evidence.chat-log-count-operation", countDialog = $("usageCountDialog");
    const countDialogHome = countDialog.parentElement;
    const sourceCountBoundary = $("usageCountBoundary").textContent, sourceCountKept = $("usageCountKept").textContent;
    const countReasons = {
        "no-records": "No records for this chat in Copilot's separate token file", "prompt-not-matched": "The prompt doesn't match Copilot's records",
        "calls-outside-rounds": "Calls fall outside the chat's model rounds", "no-calls": "No calls are recorded for the prompt",
        "index-missing-requests": "Copilot's token file has fewer recorded model calls than the chat log for one round",
        "index-call-before-prompt": "Copilot's token file dates a model call before this prompt.",
        "exchange-open": "The exchange is still open", "too-large": "The chat or its records are too large to read",
        "chat-unavailable": "The chat is no longer available", "chat-changed": "The chat changed while WIRE was checking",
        "records-unreadable": "Copilot's records couldn't be read", "journal-receipts": "The chat log has model token records. In Analyze, open the interaction, choose Tokens and then Check this chat log",
        "over-limit": "Beyond the 128 chats one check can read",
        "interaction-ineligible": "This interaction already has a count or is outside the approved history window.",
        "prompt-outside-window": "The prompt that started this interaction is outside the approved collection window. The chat log wasn't opened.",
        "interaction-ambiguous": "The original prompt or Work IQ calls do not match the saved interaction.",
        "saved-copies-disagree": "Saved copies of this interaction don't agree on the prompt, calls or timing",
        "shared-model-charge": "Different prompts in this chat claim the same model charge",
        "chat-account-unavailable": "This chat could not be matched to the currently approved Copilot account.",
        "chat-not-ready": "The complete chat log could not be checked within the read limit.",
        "chat-not-fully-read": "WIRE is still reading this chat, so the log wasn't opened. Check again once it has caught up; each Refresh in Analyze reads more.",
        "saved-reading-unavailable": "WIRE has no usable saved reading of this chat to check the log against, so the log wasn't opened.",
        "chat-log-too-large": "This chat log is larger than the 64 MiB WIRE reads for one chat, so it can't be checked. It wasn't opened.",
        "unidentified-chat-entry": "A large entry in the chat log couldn't be identified, so WIRE can't verify a count.",
        "chat-needs-refresh": "The chat log changed since WIRE last read it. Refresh in Analyze, then check again.",
        "unfinished-chat-entry": "The chat log ends partway through an entry. Check again after Copilot finishes writing it.",
        "checkpoint-not-stable": "WIRE would need to change other saved history to keep this count.",
        "interaction-not-verified": "The log does not establish a complete model count for this interaction.",
        "no-linked-receipt": "No model token records matched this interaction.",
        "no-end-after-tool-request": "The log shows the tool request, but not where the interaction ended.",
        "tool-request-after-start": "The model request was recorded after the Work IQ call started.",
        "tool-request-turn": "The model request and the Work IQ call were recorded in different turns.",
        "follow-up-link-unverified": "A later prompt in this chat doesn't record whether it continued this request, so WIRE can't verify which request owns these calls.",
        "partial-receipts": "Some model calls have no recorded token count.",
        "changed-model-receipt": "Two versions of the same model token record disagree.",
        "saved-receipt-disagreement": "The chat log and WIRE's saved history disagree about a model token record for this interaction.",
        "saved-request-disagreement": "The same reply doesn't identify the same model request in the chat log and WIRE's saved history.",
        "saved-model-disagreement": "The token record and WIRE's saved reply name different models for the same call.",
        "unmatched-saved-request": "WIRE's saved history identifies another model request for this interaction. The log has no matching charge for it.",
        "completion-mismatch": "The large Work IQ result does not match the saved call or its tool token record.",
        "repeated-tool-completion": "The chat log records more than one completion for the same Work IQ call.",
        "unmatched-tool-hook": "WIRE couldn't match a large tool hook in this log to the saved Work IQ call.",
        "chat-source-unavailable": "This chat's source is paused or no longer approved.",
        "cli-source-not-matched": "WIRE couldn't match this chat to the selected CLI source and account.",
        "cli-result-not-verified": "WIRE couldn't verify a complete tool response in this CLI chat.",
        "repeated-chat-entry": "Two chat entries share an event ID and WIRE can't verify which one to use.",
    };
    const count = { phase: "closed", preview: null, part: null, receipt: null, result: null, target: null, origin: "app", bookmark: null, windowDays: null, earlierSave: false, syncReaderAction: null,
        label: "", busy: false, timer: null, trigger: null, epoch: 0, suppressClose: false };
    const sameChatReceipt = (receipt, bookmark) => validBookmark?.(bookmark) === true && receipt.bookmark === bookmark;
    function countPanelGuard() {
        const stamp = capture(), epoch = count.epoch;
        return () => current(stamp) && countDialog.open && count.epoch === epoch;
    }
    const plural = (n, word) => `${n.toLocaleString()} ${word}${n === 1 ? "" : "s"}`;
    function countAvailable(chat = Boolean(count.target), origin = chat ? count.origin : "app") {
        const sources = sourceView();
        const sourceOn = origin === "app" ? latest?.config?.appPaused !== true : latest?.config?.cliSources?.[origin]?.paused === false;
        return !withdrawn && !native() && latest?.config?.approved === true && latest.config.enabled === true && sourceOn && (chat || latest.usageRecords === "on")
            && latest.recollection?.available === true && !(sourceCollection?.copilotOnly && sources?.status?.global.paused === true);
    }
    const unreadableCountReceipt = Symbol("unreadable count receipt");
    function storedCount(key = count.target ? chatKey : countKey) {
        try {
            const raw = sessionStorage.getItem(key);
            if (raw === null) return null;
            const value = JSON.parse(raw);
            return value && typeof value.operationId === "string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value.operationId)
                && typeof value.receiptToken === "string" && /^[a-f0-9]{64}$/.test(value.receiptToken) ? value : unreadableCountReceipt;
        } catch { return unreadableCountReceipt; }
    }
    function forgetCount() { try { sessionStorage.removeItem(count.target ? chatKey : countKey); } catch { /* the receipt check stays offered */ } count.receipt = null; }
    function countStatus(text, error = false) {
        setText("usageCountStatus", text);
        $("usageCountStatus").classList.toggle("error", error);
    }
    function showPendingCount(pending) {
        const blocked = pending === unreadableCountReceipt;
        count.receipt = blocked ? null : pending;
        count.earlierSave = Boolean(count.target && (blocked || !sameChatReceipt(pending, count.bookmark)));
        if (count.earlierSave) count.label = "";
        count.phase = blocked ? "blocked" : "uncertain";
        countStatus(blocked ? "WIRE can't read the saved count receipt. Restore access to the receipt in this tab, then check the result. No new count was requested."
            : count.earlierSave ? "Checking this earlier save won't read or change the interaction you're viewing."
            : "A count's result wasn't confirmed. Check its result before counting again.", true);
    }
    function dropCountPreview() {
        clearTimeout(count.timer);
        const operationId = count.part?.operationId ?? count.preview?.operationId;
        count.preview = null; count.part = null;
        $("usageCountCalls").querySelector("ol").replaceChildren();
        if (operationId && !withdrawn) api("/api/usage-records/cancel", { operationId }).catch(() => {});
    }
    function stopCountCheck(message) {
        const verification = count.phase === "verifying";
        dropCountPreview(); count.phase = verification ? "uncertain" : "error";
        countStatus(`${message} ${verification ? "Check the saved count before trying again." : "Nothing was saved."}`, true);
    }
    function renderCount() {
        const { phase, preview, busy: working } = count, counts = preview?.counts;
        const chat = Boolean(count.target);
        const journalReadings = !chat && preview?.refusals?.some(r => r.reason === "journal-receipts");
        const emptyTitle = journalReadings ? "No counts from the token records file" : "No interactions can be counted";
        $("usageCountTarget").hidden = !chat || !count.label;
        setText("usageCountTarget", chat ? count.label : "");
        $("usageCountCalls").hidden = !chat || !preview?.steps?.length;
        setText("usageCountBoundary", !chat ? sourceCountBoundary : count.origin === "app" && grantedRecords(latest)
            ? "WIRE reads this interaction's approved chat log for model token counts. If the log can't establish this prompt's total, it reads only this chat's rows in Copilot's approved token records file."
            : "WIRE reads this interaction's approved chat log for model token counts. It won't open Copilot's separate token records file.");
        setText("usageCountKept", chat ? "Saving fills only this missing total. Other interactions, saved reports and Copilot's files stay unchanged." : sourceCountKept);
        setText("usageCountTitle", phase === "checking" ? "Checking chats..."
            : phase === "preview" ? `Count tokens for ${plural(counts.interactions, "interaction")}?`
            : phase === "empty" ? emptyTitle : phase === "pending" ? "Counting tokens..."
            : phase === "complete" ? "Tokens counted" : phase === "uncertain" ? working ? "Checking the result..." : "Result not yet confirmed"
            : phase === "not-saved" ? "Nothing was saved" : "Count tokens in chats already read");
        if (chat) setText("usageCountTitle", ({ checking: "Checking this chat log…", reading: "More of this chat remains", verifying: "Continue checking the count",
            preview: "Save this token count?", empty: "No count to save",
            pending: "Saving the count…", complete: count.earlierSave ? "Earlier save confirmed" : "Token count saved", uncertain: working ? "Checking the result…" : "Result not yet confirmed",
            "not-saved": "Nothing was saved", error: "Chat log check" })[phase] ?? "Check this chat log");
        if (phase === "blocked") setText("usageCountTitle", "Count receipt unavailable");
        countDialog.dataset.decisionPhase = phase === "preview" ? "confirm" : phase === "uncertain" ? working ? "checking" : "unknown"
            : ["pending", "complete"].includes(phase) ? phase : ["not-saved", "error"].includes(phase) ? "error" : "";
        $("usageCountBoundary").hidden = !["checking", "error"].includes(phase);
        $("usageCountPreviewResult").hidden = !counts || !["preview", "empty", "pending"].includes(phase);
        setText("usageCountSummary", !counts ? "" : counts.interactions
            ? `${plural(counts.interactions, "interaction")} in ${plural(counts.chats, "chat")} can be counted · ${plural(counts.tokens, "token")}`
            : counts.refused ? "None of the interactions without a total in the approved chats and history window can be counted"
                : "No interaction without a total was found in the approved chats and history window");
        $("usageCountSummary").hidden = Boolean(journalReadings && !counts?.interactions);
        setText("usageCountRefused", counts?.refused ? `${counts.refused.toLocaleString()} ${journalReadings ? "not counted here" : "can't be counted"}` : "");
        if (chat && counts) setText("usageCountSummary", counts.interactions
            ? `${plural(counts.tokens, "token")} across ${plural(preview.modelCalls, "model call")}` : "");
        $("usageCountRefused").hidden = chat || !counts?.refused;
        const reasons = (counts?.refused ? preview.refusals : []).map(({ reason, count: n }) => {
            const item = document.createElement("li"); item.textContent = chat ? countReasons[reason] ?? "No verified count was found."
                : `${countReasons[reason] ?? "Not counted"} · ${n.toLocaleString()}`; return item;
        });
        $("usageCountReasons").replaceChildren(...reasons);
        $("usageCountReasons").hidden = !reasons.length;
        $("usageCountKept").hidden = !counts?.interactions;
        setText("usageCountCli", counts?.cliWithoutTotals ? `App chats only. ${plural(counts.cliWithoutTotals, "CLI interaction")} without a total stay as read; a CLI's token file isn't read.` : "");
        $("usageCountCli").hidden = !counts?.cliWithoutTotals;
        $("usageCountConfirm").hidden = !["preview", "pending"].includes(phase);
        $("usageCountConfirm").disabled = phase !== "preview" || working;
        setText("usageCountConfirm", counts?.interactions ? `Count ${plural(counts.interactions, "interaction")}` : "Count tokens");
        if (chat) setText("usageCountConfirm", "Save count");
        $("usageCountRetry").hidden = count.earlierSave || !["error", "not-saved"].includes(phase);
        $("usageCountRetry").disabled = working || !countAvailable();
        $("usageCountContinue").hidden = !["reading", "verifying"].includes(phase);
        $("usageCountContinue").disabled = working || !countAvailable();
        setText("usageCountContinue", phase === "verifying" ? "Verify next part" : "Read next part");
        $("usageCountCheck").hidden = !["uncertain", "blocked"].includes(phase);
        $("usageCountCheck").disabled = working;
        $("usageCountClose").disabled = phase === "pending";
        setText("usageCountClose", ["checking", "reading", "preview", "verifying", "pending"].includes(phase) ? "Cancel" : "Close");
        ux.pending($("usageCountConfirm"), phase === "pending");
        ux.pending($("usageCountCheck"), working && phase === "uncertain");
        const icon = phase === "complete" ? "check" : ["uncertain", "blocked"].includes(phase) && !working ? "unobserved" : working || phase === "pending" ? "pending" : "activity";
        if ($("usageCountIcon").dataset.icon !== icon) { $("usageCountIcon").replaceChildren(ux.icon(icon)); $("usageCountIcon").dataset.icon = icon; }
        $("usageCountIcon").firstElementChild?.classList.toggle("pending-indicator", working || phase === "pending");
    }
    function paintCount() {
        const available = countAvailable(false), pending = storedCount(countKey) ?? (!count.target && count.receipt);
        $("usageCountRow").hidden = withdrawn || visibleSection !== "connection" || latest?.config?.approved !== true || !(available || pending);
        $("countUsageRecords").disabled = count.busy || busy || !pending && dirty();
        ux.explainDisabled($("countUsageRecords"), !count.busy && !busy && !pending && dirty() ? "Save or cancel your changes first." : "", { compact: true });
        setText("countUsageRecords", pending === unreadableCountReceipt ? "Check count receipt" : pending ? "Check result" : "Check chats");
        const notice = pending === unreadableCountReceipt ? "The saved count receipt couldn't be read."
            : pending ? "A count's result wasn't confirmed. Check it before counting again."
            : count.result && count.result.source !== "chat-log" ? `Last count: ${plural(count.result.counts.interactions, "interaction")} · ${plural(count.result.counts.tokens, "token")}.` : "";
        setText("usageCountNotice", notice);
        $("usageCountNotice").hidden = !notice;
        const availableHere = countAvailable(), windowChanged = count.windowDays != null && latest?.config?.windowDays !== count.windowDays;
        if (countDialog.open && (!availableHere || windowChanged) && ["checking", "reading", "verifying", "preview", "empty"].includes(count.phase)) {
            count.epoch++; count.busy = false;
            stopCountCheck(availableHere ? "The approved history window changed." : count.target
                ? "Chat collection is no longer available." : "Copilot's token records are off, paused or need a new approval.");
        }
        if (countDialog.open) renderCount();
    }
    function showCountPart(value, phase, original) {
        if (!count.target || value.source !== "chat-log" || value.phase !== phase || !/^[a-f0-9-]{36}$/.test(value.operationId)
            || !/^[a-f0-9-]{36}$/.test(value.continuation) || value.counts || !Number.isFinite(Date.parse(value.expiresAt))
            || original && (value.operationId !== original.operationId || value.expiresAt !== original.expiresAt)
            || !Number.isSafeInteger(value.progress?.remainingBytes) || value.progress.remainingBytes < 1
            || !Number.isSafeInteger(value.progress.bytesRead) || value.progress.bytesRead < 1 || value.progress.bytesRead > 32 * 1024 ** 2) {
            throw new Error("The runtime didn't return a valid reading step.");
        }
        count.part = value; count.phase = phase; clearTimeout(count.timer);
        count.timer = setTimeout(() => {
            if (count.part !== value || count.phase !== phase) return;
            stopCountCheck("The check expired."); renderCount();
        }, Math.max(0, Date.parse(value.expiresAt) - Date.now()));
        const remaining = Intl.NumberFormat(undefined, { style: "unit", unit: "megabyte", maximumSignificantDigits: 2 }).format(value.progress.remainingBytes / 1e6);
        countStatus(`${remaining} left to ${phase === "reading" ? "read. Nothing has been saved." : "verify. WIRE will save the count if the full log still matches."}`);
    }
    async function previewCount(part = null) {
        const stamp = capture(), epoch = ++count.epoch;
        const pending = storedCount() ?? count.receipt;
        if (pending) { dropCountPreview(); showPendingCount(pending); renderCount(); return; }
        if (part) clearTimeout(count.timer);
        else { dropCountPreview(); count.windowDays = latest.config.windowDays; }
        count.phase = "checking"; count.busy = true; countStatus(""); renderCount();
        try {
            const preview = await api("/api/usage-records/preview", part ? { source: "chat-log", operationId: part.operationId, continuation: part.continuation }
                : count.target ? { source: "chat-log", scenarioId: count.target } : {});
            if (!current(stamp) || epoch !== count.epoch || !countDialog.open) {
                if (preview?.operationId && current(stamp)) api("/api/usage-records/cancel", { operationId: preview.operationId }).catch(() => {});
                return;
            }
            if (preview.phase === "reading") { showCountPart(preview, "reading", part); return; }
            count.part = null; count.preview = preview;
            if (count.target) $("usageCountCalls").querySelector("ol").replaceChildren(...(preview.steps ?? []).map(step => {
                const item = document.createElement("li"); item.textContent = `${step.model} · ${plural(step.total, "token")}`; return item;
            }));
            count.phase = preview.operationId ? "preview" : "empty";
            if (preview.operationId) count.timer = setTimeout(() => {
                if (count.phase !== "preview" || count.preview !== preview || !current(stamp)) return;
                dropCountPreview(); count.phase = "error";
                countStatus("The check expired. Nothing was saved. Check again.", true); renderCount();
            }, Math.max(0, Date.parse(preview.expiresAt) - Date.now()));
        } catch (error) {
            if (!current(stamp) || epoch !== count.epoch) return;
            count.phase = "error"; countStatus(`${error.message} Nothing was saved.`, true);
        } finally {
            if (current(stamp) && epoch === count.epoch) { count.busy = false; renderCount(); }
        }
    }
    function finishCount(result, receipt) {
        if (result?.operationId !== receipt.operationId || result.phase === "complete" && (result.source === "chat-log") !== Boolean(count.target)) {
            throw new Error("The result doesn't match the original token-count check.");
        }
        if (result?.phase === "complete") {
            const counts = result.counts, whole = n => Number.isSafeInteger(n) && n >= 0;
            if (!counts || !["interactions", "chats", "tokens", "refused"].every(k => whole(counts[k]))
                || !counts.chats || counts.chats > counts.interactions
                || count.target && (counts.interactions !== 1 || counts.refused !== 0 || !whole(result.modelCalls) || !result.modelCalls)) {
                throw new Error("The runtime didn't return a complete token-count receipt.");
            }
            forgetCount(); count.phase = "complete"; count.preview = null;
            if (!count.target) count.result = result;
            countStatus(count.earlierSave ? "The earlier save completed. Checking its receipt didn't change this interaction."
                : count.target ? `Saved ${plural(result.counts.tokens, "token")} for the checked interaction.` :
                `Counted ${plural(result.counts.interactions, "interaction")} in ${plural(result.counts.chats, "chat")} · ${plural(result.counts.tokens, "token")}. Saved reports are unchanged.`);
            onCommitted?.();
        } else if (result?.phase === "verification-incomplete") {
            count.phase = "uncertain";
            countStatus(count.target ? "The original check hasn't finished. Check its result after completion or expiry; don't save again."
                : "WIRE is still counting. Check the result again in a moment; don't count again.", true);
        } else if (result?.phase === "not-started") {
            forgetCount(); count.phase = "not-saved"; count.preview = null;
            countStatus(count.earlierSave ? "The earlier check didn't save a count." :
                count.target ? "No count was saved. Check this chat again." : "No count was saved for that check. Check chats again to count them.", true);
        } else throw new Error("The result couldn't be read.");
    }
    async function confirmCount(part = null) {
        const preview = count.preview, active = countPanelGuard();
        if (!active() || count.phase !== (part ? "verifying" : "preview") || count.busy || !preview?.operationId || !countAvailable()) return;
        if (Date.parse(preview.expiresAt) <= Date.now()) {
            stopCountCheck("The check expired."); renderCount(); return;
        }
        const receipt = { operationId: preview.operationId, receiptToken: preview.receiptToken, ...(count.bookmark ? { bookmark: count.bookmark } : {}) };
        const pending = storedCount() ?? count.receipt;
        if (pending && (!part || pending.operationId !== receipt.operationId || pending.receiptToken !== receipt.receiptToken)) {
            if (part || pending.operationId === receipt.operationId) { clearTimeout(count.timer); count.part = count.preview = null; }
            else dropCountPreview();
            showPendingCount(pending); renderCount(); return;
        }
        try { sessionStorage.setItem(count.target ? chatKey : countKey, JSON.stringify(receipt)); }
        catch { countStatus("This browser can't keep the result receipt, so nothing was counted. Allow session storage and check again.", true); return; }
        clearTimeout(count.timer);
        count.receipt = receipt; count.phase = "pending";
        countStatus(count.target ? "Rechecking this chat before saving its count." : "Rereading the checked chats and saving only their totals. Keep this panel open.");
        renderCount(); paintCount();
        $("usageCountStatus").focus();
        try {
            const result = await api("/api/usage-records/confirm", { operationId: receipt.operationId, ...(part ? { continuation: part.continuation } : { confirmed: true }),
                ...(count.target ? { source: "chat-log" } : {}) });
            if (active()) {
                if (result.phase === "verifying") showCountPart(result, "verifying", part ?? preview);
                else { count.part = null; finishCount(result, receipt); }
            }
        } catch (error) {
            if (!active()) return;
            if (error.recollection?.outcome === "not-saved" && error.recollection.operationId === receipt.operationId && error.outcome !== "unknown") {
                // Only the server can prove this confirmation was refused before anything was written.
                forgetCount(); count.phase = "not-saved"; count.preview = null; countStatus(error.message, true);
            } else { count.phase = "uncertain"; countStatus(`${error.message} Use Check result; counting won't run again.`, true); }
        } finally { if (active()) { renderCount(); paintCount(); } }
    }
    async function checkCount() {
        const active = countPanelGuard();
        if (!active() || count.busy) return;
        const receipt = count.receipt ?? storedCount();
        if (receipt === unreadableCountReceipt) { showPendingCount(receipt); renderCount(); return; }
        if (!receipt) {
            countStatus("No count receipt was found in this tab. Close this check and review the saved interaction before starting another.", true);
            return;
        }
        if (count.phase === "blocked") showPendingCount(receipt);
        count.busy = true; renderCount();
        try {
            const result = await api("/api/usage-records/status", { operationId: receipt.operationId, receiptToken: receipt.receiptToken });
            if (active()) finishCount(result, receipt);
        } catch (error) {
            if (active()) countStatus(`Couldn't read the result. ${error.message} Nothing was counted again.`, true);
        } finally { if (active()) { count.busy = false; renderCount(); paintCount(); } }
    }
    function openCount(event, scenarioId = null, label = "", bookmark = null, syncReaderAction = null, origin = "app") {
        if (!current(capture()) || (scenarioId ? !storedCount(chatKey) && !countAvailable(true, origin) : $("countUsageRecords").disabled) || countDialog.open) return;
        count.epoch++;
        count.trigger = event.currentTarget;
        const pending = storedCount(scenarioId ? chatKey : countKey) ?? (Boolean(count.target) === Boolean(scenarioId) ? count.receipt : null);
        count.target = scenarioId;
        count.origin = origin;
        count.syncReaderAction = syncReaderAction;
        count.bookmark = scenarioId && validBookmark?.(bookmark) ? bookmark : null;
        count.earlierSave = false; count.receipt = null; count.label = label;
        $("usageCountCalls").open = false; $("usageCountCalls").querySelector("ol").replaceChildren();
        if (scenarioId) document.body.append(countDialog);
        count.part = null; count.preview = null; count.busy = false; countStatus("");
        count.phase = "checking";
        if (pending) showPendingCount(pending);
        renderCount();
        countDialog.showModal();
        countDialog.querySelector(".decision-body").scrollTop = 0;
        $("usageCountClose").focus();
        if (!pending) void previewCount();
    }
    $("countUsageRecords").addEventListener("click", openCount);
    $("usageCountConfirm").addEventListener("click", () => { void confirmCount(); });
    $("usageCountContinue").addEventListener("click", () => {
        if (!count.part || count.busy || !countAvailable()) return;
        if (count.phase === "reading") void previewCount(count.part);
        else if (count.phase === "verifying") void confirmCount(count.part);
    });
    $("usageCountRetry").addEventListener("click", () => { if (!count.earlierSave && countAvailable() && !count.busy) void previewCount(); });
    $("usageCountCheck").addEventListener("click", () => { void checkCount(); });
    $("usageCountClose").addEventListener("click", () => { if (count.phase !== "pending") countDialog.close(); });
    countDialog.addEventListener("cancel", event => { if (count.phase === "pending") event.preventDefault(); });
    countDialog.addEventListener("close", () => {
        if (countDialog.parentElement !== countDialogHome) countDialogHome.append(countDialog);
        if (count.suppressClose) { count.suppressClose = false; return; }
        count.epoch++; count.busy = false;
        if (count.phase === "verifying") stopCountCheck("Verification stopped.");
        if (count.phase !== "uncertain") { dropCountPreview(); count.phase = "closed"; }
        paintCount();
        count.syncReaderAction?.(); count.syncReaderAction = null;
        const trigger = count.trigger;
        count.trigger = null;
        if (trigger?.isConnected && trigger.checkVisibility()) ux.restoreFocus(trigger);
        else if (count.target) {
            const heading = document.querySelector('#requestContent [data-reader-section="usage"] h2');
            if (heading?.checkVisibility()) { heading.tabIndex = -1; ux.restoreFocus(heading); }
        }
    });
    countDialog.addEventListener("keydown", event => {
        if (event.key !== "Tab") return;
        const controls = [...countDialog.querySelectorAll("button, summary")].filter(node => !node.disabled && node.checkVisibility());
        if (!controls.length) { event.preventDefault(); $("usageCountStatus").focus(); return; }
        const first = controls[0], last = controls.at(-1);
        if (event.shiftKey && (document.activeElement === first || !countDialog.contains(document.activeElement))) { event.preventDefault(); last.focus(); }
        else if (!event.shiftKey && (document.activeElement === last || !countDialog.contains(document.activeElement))) { event.preventDefault(); first.focus(); }
    });
    function withdrawCount() {
        count.epoch++; clearTimeout(count.timer);
        // A dispatched confirmation stays checkable through its stored receipt; withdrawal isn't proof it failed.
        count.phase = count.phase === "pending" || count.receipt ? "uncertain" : "closed";
        count.part = null; count.preview = null; count.result = null; count.busy = false; count.trigger = null; count.target = null; count.label = ""; count.receipt = null;
        count.bookmark = null; count.earlierSave = false; count.syncReaderAction = null;
        if (countDialog.open) { count.suppressClose = true; countDialog.close(); }
        for (const id of ["usageCountSummary", "usageCountRefused", "usageCountStatus", "usageCountNotice", "usageCountTarget"]) setText(id, "");
        $("usageCountCalls").querySelector("ol").replaceChildren();
        $("usageCountReasons").replaceChildren();
        $("usageCountRow").hidden = true;
    }
    function withdrawAccess() {
        withdrawCount();
        if (!withdrawn) {
            const original = sourceValues(baseline);
            if (native()) safeDraft = null;
            else if (!safeDraft || initialized) safeDraft = {
                window: $("collectionWindow").value, cadence: $("collectionCadence").value,
                changed: initialized && ($("collectionWindow").value !== String(original.windowDays)
                    || $("collectionCadence").value !== String(original.pollSeconds)),
            };
            epoch++;
        }
        withdrawn = true;
        closePicker();
        for (const [id] of pathFields) $(id + "Browse").disabled = true;
        $("tokenPermissionActions").hidden = true;
        $("sourceUsageRecords").closest("label").hidden = false;
        reviewReturn = null;
        guidedReview = firstApprovalConfirmed = false;
        sharedRecovery = false; recoveryHidden = true;
        nativeConfiguration?.withdraw();
        $("nativeCollectionSurfaces").value = "";
        // A dispatched change stays uncertain; withdrawal is not proof of cancellation.
        uncertain ||= pendingOperation?.kind === "write" && pendingOperation.dispatched;
        revokedWrite ||= uncertain;
        if (pendingOperation?.kind !== "write" || !pendingOperation.dispatched) {
            pendingOperation = null; busy = false; pendingAction = "";
        }
        latest = baseline = null; readError = ""; initialized = false; stale = false; checking = false;
        explanations.clear();
        for (const id of ["sourceDatabase", "sourceSessions"]) {
            $(id).value = "";
            clearAttribute($(id), "value"); clearAttribute($(id), "title");
        }
        // The token-records path, account and switch describe the withdrawn account's grant.
        $("sourceUsageRecords").checked = false;
        delete $("sourceUsageRecordsState").dataset.state;
        clearText($("approvalScope")); $("approvalScope").replaceChildren(); delete $("approvalScope").dataset.signature;
        for (const id of ["sourceUsageRecordsFile", "sourceUsageRecordsAccount", "sourceUsageRecordsState", "connectionSourceSummary", "settingsMessage", "settingsConnectionError",
            "sourceChangeImpact", "sourceSuggestion", "settingsDraftStatus", "connectionStatus",
            "connectionSourceTitle", "connectionSourceHelp", "pauseCollection"]) {
            clearText($(id)); $(id).replaceChildren();
        }
        for (const id of ["approvedConnection", "sourceCommit", "registeredSourceNotice",
            "settingsMessage", "settingsConnectionError", "sourceChangeImpact", "sourceSuggestion", "approvalScope",
            "settingsDraftStatus", "reloadSettings", "firstCollectionWait", "firstCollectionActivity"]) $(id).hidden = true;
        for (const id of [...fields, "nativeCollectionSurfaces", "collectNow", "pauseCollection", "connectCollection",
            "saveCollection", "cancelPreferences", "cancelSource", "reloadSettings"]) {
            $(id).disabled = true;
            if (id !== "collectNow" && id !== "nativeCollectionSurfaces" && !fields.includes(id)) {
                ux.tooltip($(id), "Connection access is unavailable.");
                ux.explainDisabled($(id), "Connection access is unavailable.", { compact: true });
            }
        }
        $("connectCollection").removeAttribute("data-intent");
        ux.pending($("settingsDraftStatus"), false); ux.pending($("sourceChangeImpact"), false);
        ux.hideTooltip();
    }
    function resumeAccess() {
        const token = api.publicationToken();
        if (!publicationCurrent(token)) return false;
        withdrawn = false;
        return true;
    }
    window.addEventListener("beforeunload", event => {
        if (!dirty() && !busy && !safeDraft?.changed) return;
        event.preventDefault(); event.returnValue = "";
    });
    return { receive, withdrawAccess, resumeAccess, openSourceReview, canReviewSource, revealSource: origin => cliSources?.reveal(origin),
        chatLogControl: scenario => {
            const origin = scenario.sourceOrigin ?? "app";
            if (withdrawn || !sourceCollection?.copilotOnly || !["app", "cli-windows", "cli-wsl"].includes(origin)
                || !["copilot-app", "copilot-app-chat"].includes(scenario.sourceHost)) return null;
            const pending = storedCount(chatKey);
            if (pending === unreadableCountReceipt) return { label: "Check count receipt" };
            if (pending) return { label: sameChatReceipt(pending, scenario.interactionBookmark) ? "Check saved count" : "Check earlier save" };
            // A check reads only the main chat; it refuses calls a sub-agent made, so none is offered for them.
            if (scenario.usage || scenario.usageProgress || scenario.usageGap === "shared-model-charge" || scenario.promptAssociationEvidence?.method === "delegated-task" || !scenario.toolCalls?.length || scenario.sample || scenario.isLegacy || !scenario.userPrompt?.sourceEventId
                || !latest?.config?.approved) return null;
            if (origin !== "app" && !latest.config.cliSources?.[origin]) return null;
            if (latest.config.enabled === false || (origin === "app" ? latest.config.appPaused === true : latest.config.cliSources[origin].paused) || sourceView()?.status?.global.paused === true)
                return { help: "Chat log checks are paused. Resume collection to check this interaction." };
            if (!countAvailable(true, origin) || dirty() || busy) return null;
            return { label: "Check this chat log", help: origin === "app" && grantedRecords(latest)
                ? "Reads this chat, and if needed its rows in Copilot's approved token records, for a missing token count. Checking doesn't save anything."
                : "Reads this chat for a missing token count. Checking doesn't save anything." };
        },
        openChatLog: (trigger, scenario, syncReaderAction) => {
            const text = scenario.userPrompt?.text ?? "";
            openCount({ currentTarget: trigger }, scenario.scenarioId, text.length > 120 ? text.slice(0, 119) + "…" : text, scenario.interactionBookmark, syncReaderAction, scenario.sourceOrigin ?? "app");
        },
        expandSource() { if (!sourceExpanded && current(capture())) { sourceExpanded = true; paint(); } },
        expandCliSource(origin) { if (current(capture())) cliSources?.expand(origin); },
        setSharedRecovery(value) {
            sharedRecovery = value;
            if (current(capture())) hideRecovery(recoveryHidden);
        },
        receiveAccess() { if (latest && current(capture())) paint(); },
        hasNativeConfiguration: () => nativeView()?.present === true,
        nativeConfigurationIntent: () => nativeView()?.intent ?? null,
        hasDraft: () => Boolean(safeDraft?.changed) || dirty() || nativeView()?.stale === true, isBusy: () => busy,
        hasUnconfirmedChange: () => uncertain || Boolean(pendingOperation) || checking,
        explain: id => current(capture()) ? explanations.get(id) || "" : "",
        canRefresh() {
            if (!current(capture())) return false;
            if (sourceCollection?.controlsActive && !sourceView().actions.github.includes("collect-now")) return false;
            const control = native();
            return (!control || control.enabled && control.retained && control.connected
                && collectionStatus.persistence(latest)?.actions.includes("collect-now") === true)
                && initialized && !busy && !uncertain && !readError && !stale && !dirty()
                && !nativeView()?.stale && !nativeView()?.needsRead;
        },
        unavailable(error, token) { if (!delivered(token)) return false; readError = error; paint(); return delivered(token); },
        setSection(section, setting) {
            if (visibleSection === section && visibleSetting === setting) return;
            const sectionChanged = visibleSection !== section;
            if (section !== "connection") { firstApprovalConfirmed = false; closePicker(); }
            visibleSection = section;
            visibleSetting = setting;
            if (sectionChanged && !busy && !uncertain && !$("settingsMessage").classList.contains("error")) message("");
            paint();
        },
        setChecking(value, token) { if (!delivered(token)) return false; if (checking !== value) { checking = value; paint(); } return delivered(token); } };
}
