import { screenTokens } from "./tokens.mjs";
import { fontFaceStyles } from "../lib/typeface.mjs";
import { uxStyles } from "./ux-styles.mjs";
import { visualStyles } from "./visual-styles.mjs";
import { sidebarStyles } from "./sidebar-styles.mjs";
import { dimensionalChartStyles, screenServiceInkStyles } from "./dimensional-charts-styles.mjs";
import { toolbarStyles } from "./toolbar-styles.mjs";
import { metadataStyles } from "./metadata-styles.mjs";
import { selectStyles } from "./select-styles.mjs";
import { reportJourneyStyles } from "./report-journey-styles.mjs";
import { settingsStyles } from "./settings-styles.mjs";
import { periodFlowStyles } from "./period-flow-styles.mjs";
import { textAccessStyles } from "./text-access-styles.mjs";
import { messageMarkdownStyles } from "./message-markdown.mjs";
import { semanticCueStyles } from "./semantic-cue-styles.mjs";
import { percentageChartStyles } from "./percentage-charts-styles.mjs";
import { contextualActionStyles } from "./contextual-action-styles.mjs";
import { homeResultFilterStyles } from "./home-result-filter-styles.mjs";
import { promptAuthorStyles } from "./prompt-author-styles.mjs";
import { analyzeLayoutStyles } from "./analyze-layout-styles.mjs";

// These components already own their painted surface independently of their hit target.
const textAction = ":is(button,a.button-link):not(.icon-only,.select-trigger,.theme-trigger,.ux-help,.ux-copy,.filter-clear,.navigation-collapse,.wire-account-trigger,.wire-account-action,.filter-chip,.report-step,.report-tile-open,.report-calendar-day,.trends-option,.trends-highlight,.saved-report-title,.saved-report-summary,[role=tab],.comparison-pattern-title,.comparison-chart-mark,.time-column,.chart-row,.chart-data-action,.document-back,.document-view-mode,.prepared-file-choice,.saved-pdf-page-choice):not(:where(.wire-section-nav>*,.footer-utilities>*))";

export const styles = `
/* Shared screen presentation; saved output uses its own tokens. */
${screenTokens}
${fontFaceStyles}
:root {--card-reading-inset:18px;--task-content-width:74rem;--task-field-height:max(44px,calc(1lh + 18px))}
* {box-sizing:border-box}
html,body {margin:0;min-width:0}
html {background:var(--page);font-family:var(--font);scroll-padding-top:100px}
body {background:var(--page);color:var(--ink);font:var(--type-body)/var(--leading-ui) var(--font);font-variant-numeric:tabular-nums;color-scheme:inherit}
.screen-explanation {font-size:var(--type-body);line-height:1.5;font-weight:var(--weight-regular);overflow-wrap:anywhere}
#workspace[data-navigation-pending]>:not(#navigationPending) {display:none!important}
.navigation-pending {padding:24px 0;color:var(--muted)}
button,input,select,.button-link {font:var(--type-control)/var(--leading-control) var(--font);letter-spacing:var(--tracking-ui);color:inherit}
button,select,input:not([type=checkbox]),.button-link {min-height:var(--pill-height);border:1px solid var(--control);border-radius:var(--radius-small);padding:8px 14px;background:var(--paper);max-width:100%;min-width:0}
button,.button-link {border-radius:var(--action-radius,var(--radius-control))}
input:not([type=checkbox]):not([type=radio]),select {border-radius:var(--radius-field)}
button,.button-link {background:var(--pill-fill);color:var(--pill-ink);border-color:var(--pill-border);font-weight:var(--pill-weight);padding-inline:var(--pill-inset)}
select {padding-right:8px;cursor:pointer}
input::placeholder {color:var(--muted);opacity:1}
option {background:var(--paper);color:var(--ink)}
button,.button-link {cursor:pointer;touch-action:manipulation}
button:disabled {cursor:not-allowed;background:transparent;border-color:var(--rule);color:var(--muted)}
button:hover:not(:disabled),.button-link:hover {border-color:var(--pill-hover-border,var(--control));background:var(--pill-hover);color:var(--pill-ink)}
button:active:not(:disabled),.button-link:active {background:var(--pill-pressed);color:var(--pill-ink)}
a {color:var(--accent);text-decoration:none}
a:is(:hover,:active) {color:var(--ink)}
:is(button,a,input,select,summary):focus-visible {outline:2px solid var(--focus);outline-offset:3px}
:is(h1,h2,h3,h4,h5,h6)[tabindex="-1"] {position:relative;outline:none;border-radius:0}
:is(h1,h2,h3,h4,h5,h6)[tabindex="-1"]:focus-visible::before {content:"";position:absolute;inset-block:.125em;inset-inline-start:-8px;width:3px;background:var(--focus)}
@media(forced-colors:active) {
 :is(h1,h2,h3,h4,h5,h6)[tabindex="-1"]:focus-visible::before {background:Highlight;forced-color-adjust:none}
}
input[type=checkbox] {width:18px;height:18px;flex:0 0 auto}
input:is([type=checkbox],[type=radio]) {accent-color:var(--toggle-on)}
h1,h2,h3,p {margin:0;min-width:0;overflow-wrap:anywhere}
h1 {font-size:var(--type-title);font-weight:var(--weight-strong);line-height:var(--leading-heading);letter-spacing:var(--tracking-heading);text-wrap:balance}
h2 {font-size:var(--type-section);font-weight:var(--weight-strong);line-height:var(--leading-section)}
h3 {font-size:var(--type-body);font-weight:var(--weight-strong);line-height:var(--leading-ui)}
:is(b,strong,h4,h5,h6) {font-weight:var(--weight-strong)}
.chart-heading h2,.percentage-card h3 {text-transform:none;letter-spacing:normal}
p {max-width:72ch}
.muted {color:var(--muted);font-size:var(--type-caption)}
.collector-panel {margin-bottom:20px;padding:12px 16px;border-radius:var(--radius);background:var(--paper)}
.collector-heading {display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px}
.collector-heading>p {font-weight:600}
.collector-state {min-width:0}
.collector-heading .page-actions button {min-height:44px}
#collectionStatus {font-weight:600}
#collectionStatus[data-severity=error] {color:var(--danger)}
#collectionTimes {display:flex;flex-wrap:wrap;gap:4px 16px;margin-top:2px;font-size:var(--type-caption)}
.collector-panel>.detail-disclosure {margin-top:0}
.collector-panel>.detail-disclosure>summary {min-height:44px;align-content:center;color:var(--muted)}
.collection-issues {margin-top:4px}
.collection-issues>summary {display:flex;align-items:center;gap:8px;min-height:44px;cursor:pointer;list-style:none;color:var(--warning);border-radius:var(--radius-small)}
.collection-issues>summary::-webkit-details-marker {display:none}
.collection-issues>summary:hover {background:var(--canvas)}
.collection-issues[data-severity=error]>summary {color:var(--danger)}
#collectionIssueIcon {display:flex;flex:none}
#collectionIssueLabel {flex:1;min-width:0;overflow-wrap:anywhere}
.collection-issue-action {color:var(--accent);flex:none}
.collection-issues-body {padding:16px;background:var(--canvas);border-radius:var(--radius-small)}
.collection-issues-body>p {margin-top:8px}
.history-reason {margin-top:12px;background:var(--paper);border-radius:var(--radius-small);padding:0 12px}
.history-reason>summary,.history-issue>summary {cursor:pointer;min-height:44px;padding:10px 0}
.history-reason-body>p {margin-top:8px}
.history-issue {border-top:1px solid var(--rule)}
.history-issue-identity {display:inline-flex;vertical-align:top;flex-direction:column;max-width:calc(100% - 24px);gap:2px;overflow-wrap:anywhere}
.history-issue-name {font-weight:600}
.history-issue-detail {padding:0 0 12px 18px;display:grid;gap:8px}
.collection-issues .history-issue-detail>p {margin:0}
.collection-issues .history-reason-body>p {margin:8px 0 0}
.history-issue-detail .detail-disclosure {margin-top:0}
.history-issue-detail .detail-disclosure>summary {min-height:44px;align-content:center}
@media(max-width:600px) {
 .collector-heading {gap:8px}
 .collector-heading .page-actions {justify-content:start;flex-shrink:1}
 .collection-issues>summary {flex-wrap:wrap;padding:6px 0}
 #collectionIssueLabel {flex-basis:calc(100% - 36px)}
 .collection-issue-action {margin-left:28px}
 .collection-issues-body {padding:12px}
}
.collector-form {display:grid;gap:8px;margin:16px 0;max-width:780px}
.collector-form>input {width:100%}
.collector-form fieldset {display:flex;flex-wrap:wrap;gap:12px;border:0;padding:8px 0}
.collector-form fieldset label,.collector-approval {display:flex;align-items:center;gap:8px;min-height:44px}
.collector-form>button {justify-self:start;min-height:44px}
.collector-panel .detail-disclosure>p {margin-top:12px}
.collector-panel .mono {overflow-wrap:anywhere}
.mono {font-family:var(--mono);overflow-wrap:anywhere}
.quiet {--pill-fill:transparent;--pill-border:transparent;--pill-hover-border:transparent;--action-shadow:none;border-color:transparent;background:transparent;color:var(--muted);font-weight:var(--weight-regular)}
.quiet:hover:not(:disabled) {background:var(--pill-hover);color:var(--pill-ink)}
.quiet:active:not(:disabled) {background:var(--pill-pressed);color:var(--pill-ink)}
.primary {--pill-fill:var(--accent-fill);--pill-ink:var(--on-accent);--pill-border:transparent;--pill-hover-border:transparent;--pill-hover:var(--primary-hover);--pill-pressed:var(--primary-pressed);--action-shadow:var(--control-shadow);color:var(--pill-ink);font-weight:var(--weight-strong)}
button.danger {--pill-fill:transparent;--pill-ink:var(--danger);--pill-border:var(--danger);--pill-hover-border:var(--danger);--pill-hover:color-mix(in srgb,var(--danger) 6%,var(--paper));--pill-pressed:color-mix(in srgb,var(--danger) 10%,var(--paper));white-space:normal;overflow-wrap:anywhere}
button.danger:not(:disabled) {color:var(--danger)}
.text-link {font-weight:var(--weight-medium);text-decoration:none}
a.text-link.icon-action {min-height:24px;padding-inline:4px;border-radius:var(--radius-control);text-decoration:none}
a.text-link.icon-action:is(:hover,:focus-visible) {background:var(--hover);color:var(--ink)}
a.text-link.icon-action:focus-visible {outline-offset:-2px}
a.text-link.icon-action:active {background:var(--pill-pressed)}
@media(pointer:coarse) {a.text-link.icon-action {min-height:44px}}
.button-link {display:inline-flex;align-items:center;justify-content:center;gap:var(--pill-gap);min-height:var(--pill-height);white-space:normal;overflow-wrap:anywhere}
:is(a.button-link,a.result-link,.primary-navigation a,.app-header nav a,.footer-utilities a,.settings-categories a,.settings-search-results a):any-link {text-decoration:none}
[hidden] {display:none!important}
.app-header {position:sticky;top:0;z-index:3;background:var(--paper);border-bottom:1px solid var(--rule)}
.header-inner {max-width:1248px;margin:auto;display:flex;gap:var(--space-lg);align-items:center;padding:12px var(--space-xl);min-height:76px}
.brand {font-size:16px;font-weight:var(--weight-strong);white-space:nowrap;color:var(--ink);text-decoration:none}
.app-header nav {display:flex;gap:4px;align-items:center}
.app-header nav a {display:flex;align-items:center;justify-content:center;color:var(--muted);text-decoration:none;border:1px solid transparent;border-radius:var(--radius-pill);padding:8px 14px;min-height:40px}
.app-header nav a:hover {background:var(--hover);color:var(--ink)}
.app-header nav a[aria-current=page] {color:var(--accent);background:var(--accent-soft);font-weight:600;border-color:var(--accent)}
.theme-control {display:flex;align-items:center;gap:8px;margin-left:auto;color:var(--muted)}
.visually-hidden {position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
main {max-width:1200px;margin:0 auto;padding:var(--space-2xl) var(--space-xl) var(--space-3xl)}
.page-heading {display:flex;justify-content:space-between;align-items:center;gap:var(--space-xl);margin-bottom:var(--space-xl)}
.page-heading p {color:var(--muted);margin-top:8px}
#pageTitle{display:flex;align-items:center;gap:10px}
.page-title-text{min-width:0}
.page-title-icon{display:inline-flex;flex:none;align-items:center}
.page-title-icon>.wire-icon{width:24px;height:24px}
.page-actions {display:flex;flex-wrap:wrap;align-items:center;justify-content:end;gap:8px;flex-shrink:0}
#accessShell .page-actions {flex-shrink:1;max-width:100%;justify-content:start}
#pageHeadingActions:not(:has(> :not([hidden]))) {display:none}
.reset-view {color:var(--accent);white-space:nowrap}
/* The native 24px reset glyph extends into existing padding without growing the 44px target. */
.reset-view>.wire-icon {margin-block:-2px}
.breadcrumbs {display:flex;flex-wrap:wrap;gap:8px;align-items:center;min-height:24px;margin-bottom:16px}
.breadcrumbs:empty {display:none}
.breadcrumbs a {text-decoration:none}
.breadcrumbs span {color:var(--muted)}
.filters {display:flex;flex-wrap:wrap;gap:var(--space-md);align-items:end;padding:var(--space-lg);border:1px solid var(--rule);border-radius:var(--radius);background:var(--paper)}
.filters label,.collection-tools label {display:flex;flex-direction:column;gap:4px;color:var(--muted);flex:1 1 130px;min-width:0}
.filters select {color:var(--ink);width:100%}
.date-fields {width:100%;display:flex;gap:12px;align-items:end;flex-wrap:wrap}
.filter-chips {display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-top:12px;min-height:12px}
.filter-chips:empty {margin:0}
.filter-chips:not(:empty) {margin-bottom:16px}
.filter-chip {min-height:32px;padding:4px 12px;background:var(--accent-soft);border-color:var(--control)}
.insight-header {display:flex;justify-content:space-between;align-items:end;gap:var(--space-xl);padding:var(--space-2xl) 0 var(--space-xl)}
.eyebrow {color:var(--muted);margin-bottom:4px}
.activity-total {display:flex;flex-wrap:wrap;align-items:baseline;gap:10px}
#activityCount {font-size:36px;line-height:1.2;font-weight:600;font-variant-numeric:tabular-nums;letter-spacing:-.04em}
#activityUnit {font-size:var(--type-reading);color:var(--muted)}
#takeaway {margin-top:8px;max-width:60ch}
.view-switch {display:flex;flex-shrink:0;padding:4px;border:1px solid var(--rule);border-radius:var(--radius-pill);background:var(--canvas);gap:2px}
.view-switch button {min-height:34px;padding:6px 10px;border-color:transparent;background:transparent;white-space:nowrap}
.view-switch button[aria-pressed=true] {background:var(--paper);border-color:var(--accent);font-weight:600;color:var(--accent)}
.chart-panel {background:var(--paper);border:1px solid var(--rule);border-radius:var(--radius);padding:var(--space-xl);min-width:0;box-shadow:var(--shadow)}
.chart-heading {display:flex;justify-content:space-between;gap:12px;align-items:center;margin-bottom:var(--space-xl)}
.bucket-control {display:flex;align-items:center;gap:8px;font-size:var(--type-caption);color:var(--muted)}
.bucket-control select {min-height:34px;background:var(--paper)}
.time-chart {display:grid;align-items:end;gap:4px;height:220px;min-width:0;border-bottom:1px solid var(--control)}
.time-slot {position:relative;height:100%;min-width:0;display:flex;align-items:end;justify-content:center}
.time-column {display:block;width:min(100%,36px);min-width:0;min-height:0;border:0;padding:0;background:transparent;border-radius:3px 3px 0 0}
.time-column:hover:not(:disabled),.time-column:active:not(:disabled) {background:transparent}
.time-column:hover .time-stack {filter:brightness(1.12);outline:2px solid var(--accent);outline-offset:2px}
.time-stack {width:100%;height:100%;display:flex;flex-direction:column-reverse;border-radius:3px 3px 0 0;overflow:clip}
.time-zero {display:block;width:min(100%,36px);height:2px;background:var(--control)}
.time-zero:focus-visible {outline:2px solid var(--focus);outline-offset:3px}
.chart-data-action {min-height:32px;padding:4px 8px;color:var(--accent)}
.time-segment {display:block;flex:0 0 auto;min-height:0;background:var(--chart-teal-label)}
.time-segment.failure {background:var(--chart-pink-label)}
.time-segment.transport {background:var(--chart-cyan-label)}
.time-segment.unknown {background:var(--chart-slate-label)}
.time-segment.other {background:var(--chart-violet-label)}
.time-segment.partial {background:var(--chart-orange-label)}
.time-axis {display:flex;justify-content:space-between;font-size:12px;color:var(--muted);padding-top:10px;gap:12px}
.chart-row {display:grid;grid-template-columns:minmax(130px,25%) minmax(0,1fr) 44px;align-items:center;gap:16px;padding:12px 10px;width:100%;border:1px solid transparent;border-bottom-color:var(--rule);border-radius:var(--radius-small);background:transparent;text-align:left;white-space:normal}
.group-name {overflow-wrap:anywhere;font-size:13px}
.row-bar {display:flex;height:18px;border-radius:6px;overflow:clip;background:var(--canvas)}
.bar-part {background:var(--chart-teal-label);height:100%;flex:0 0 auto}
.bar-part.failure {background:var(--chart-pink-label)}
.bar-part.transport {background:var(--chart-cyan-label)}
.bar-part.unknown {background:var(--chart-slate-label)}
.bar-part.other {background:var(--chart-violet-label)}
.bar-part.partial {background:var(--chart-orange-label)}
.row-total {font-variant-numeric:tabular-nums;text-align:right;font-weight:600}
.chart-footer {display:flex;justify-content:space-between;gap:16px;align-items:center;margin-top:12px;font-size:12px;color:var(--muted)}
.chart-footer:empty {display:none}
.chart-footer>span:nth-child(2) {white-space:nowrap}
.chart-footer button {min-height:32px}
.result-summary {display:flex;gap:var(--space-sm);flex-wrap:wrap;align-items:center;padding:var(--space-lg) 0}
.result-summary button {display:flex;gap:8px;align-items:center;border:1px solid var(--control);background:var(--paper);padding:6px 12px;min-height:36px}
.result-count {font-weight:600;font-variant-numeric:tabular-nums}
.swatch {width:9px;height:9px;border-radius:3px;background:var(--chart-teal-label);flex-shrink:0}
.swatch.failure {background:var(--chart-pink-label)}
.swatch.transport {background:var(--chart-cyan-label)}
.swatch.unknown {background:var(--chart-slate-label)}
.swatch.other {background:var(--chart-violet-label)}
.swatch.partial {background:var(--chart-orange-label)}
.chart-actions {display:flex;flex-wrap:wrap;justify-content:space-between;gap:12px;align-items:start}
details {min-width:0}
summary {cursor:pointer;min-height:40px;padding:8px 0;overflow-wrap:anywhere}
details p {margin:8px 0;color:var(--muted)}
.supporting {margin-top:var(--space-sm);border-top:1px solid var(--rule);color:var(--muted)}
.collection-tools {display:flex;flex-wrap:wrap;gap:12px;align-items:end;margin:16px 0}
.collection-tools label {max-width:240px}
.section-heading {display:flex;gap:16px;justify-content:space-between;align-items:end;margin:var(--space-xl) 0}
.search-label {display:flex;flex-direction:column;gap:4px;color:var(--muted)}
.search-label input {width:240px}
.request-row {display:grid;grid-template-columns:24px minmax(0,1fr) auto;align-items:start;gap:12px;padding:16px;border:1px solid var(--rule);border-radius:var(--radius-small);background:var(--paper);margin-top:8px}
.request-row input {margin-top:4px}
.request-link {color:var(--ink);text-decoration:none;display:block;overflow-wrap:anywhere}
.request-meta {display:flex;gap:8px;flex-wrap:wrap;color:var(--muted);margin-top:6px}
.status {font-weight:var(--weight-medium);border-radius:var(--radius-pill);padding:3px 9px;background:var(--canvas);display:inline-block}
.status.failure {color:var(--danger)}
.status.unknown {color:var(--muted)}
.status.success {color:var(--success)}
.pager {display:flex;flex-wrap:wrap;justify-content:end;align-items:center;gap:12px;margin-top:20px;font-size:12px;color:var(--muted)}
.pager:empty {display:none}
.request-intro {border:1px solid var(--rule);border-radius:var(--radius);background:var(--paper);padding:24px}
.request-intro p {max-width:76ch}
.request-intro .muted {margin-bottom:8px}
.request-actions {display:flex;gap:12px;align-items:center;flex-wrap:wrap;margin:20px 0}
.journey {margin:24px 0;padding:0;list-style:none}
.journey-item {border-left:2px solid var(--rule);padding:0 0 24px 20px;margin-left:6px}
.journey-item:last-child {padding-bottom:0}
.journey-item h3 {margin-bottom:4px}
.journey-item p {color:var(--muted)}
.journey-result {margin-top:8px}
.detail-disclosure {border-top:1px solid var(--rule);margin-top:12px}
.journey-item>.detail-disclosure {border-top:0;margin-top:4px}
.journey-item>.detail-disclosure>summary {min-height:44px}
.journey-item:not(:last-child)>.detail-disclosure {border-bottom:1px solid var(--rule)}
.facts {display:grid;grid-template-columns:minmax(100px,25%) minmax(0,1fr);gap:8px 16px;margin:12px 0;font-size:12px}
.facts dt {color:var(--muted)}
.facts dd {margin:0;overflow-wrap:anywhere}
pre {white-space:pre-wrap;overflow-wrap:anywhere;word-break:break-word;font:12px/1.65 var(--mono);background:var(--canvas);padding:16px;border-radius:var(--radius-small);max-height:360px;overflow:auto}
.original-prompt pre {font:14px/1.7 var(--font)}
.report-start {display:flex;align-items:start;justify-content:space-between;gap:24px;padding:24px;border:1px solid var(--rule);border-radius:var(--radius);background:var(--paper)}
.report-start>button {flex-shrink:0}
.report-start p {color:var(--muted);margin-top:6px}
.report-entry {display:flex;align-items:start;gap:16px;justify-content:space-between;padding:20px 0;border-bottom:1px solid var(--rule)}
.report-entry>div:first-child {min-width:0;flex:1}
.report-entry .actions {display:flex;flex-wrap:wrap;gap:8px;justify-content:end}
.report-entry p {color:var(--muted);margin-top:4px}
.report-document {padding:20px;border:1px solid var(--rule);border-radius:var(--radius-small);background:var(--paper)}
.report-document p {margin:8px 0}
.report-document h3 {margin-top:16px}
.report-document ul {padding-left:20px}
/* Passive screen notices share a reading treatment, not control or panel geometry.
   The body qualifier keeps Compare's saved-output stylesheet unchanged. */
body :is(.notice,.comparison-notice) {
 width:fit-content;max-width:min(100%,72ch);min-width:0;
 padding:.5rem .75rem;border:0;border-inline-start:2px solid var(--rule);border-radius:0;
 background:transparent;box-shadow:none;color:var(--ink);
 font:var(--weight-regular) var(--type-body)/var(--leading-ui) var(--font);
 margin-block:0 var(--space-lg);overflow-wrap:anywhere
}
body .notice.error {border-inline-start-color:var(--danger)}
body .notice.stale {border-inline-start-color:var(--warning)}
body :is(.notice,.comparison-notice)>:is(p,strong,span) {font:inherit}
body :is(.notice,.comparison-notice)>:first-child {margin-block-start:0}
body :is(.notice,.comparison-notice)>:last-child {margin-block-end:0}
body :is(.notice,.comparison-notice)>*+* {margin-block-start:var(--space-sm)}
body :is(.notice,.comparison-notice) :is(button,.button-link) {margin-block-start:var(--space-sm)}
body :is(.notice,.comparison-notice)+:is(h2,h3,section,fieldset) {margin-block-start:var(--space-xl)}
body :is(h2,h3)+:is(.notice,.comparison-notice) {margin-block-start:var(--space-sm)}
body .report-comparison>:is(section,table,details):not(:first-child) {margin-block-start:var(--space-xl)}
body .report-comparison>section>h2 {margin-block-end:var(--space-sm)}
@media(forced-colors:active) {
 body :is(.notice,.comparison-notice) {border-inline-start-color:CanvasText}
}
.empty-state {padding:36px 20px;text-align:center;background:var(--canvas);border-radius:var(--radius)}
.empty-state p {margin:8px auto 16px;color:var(--muted);max-width:54ch}
.loading-state p {color:var(--muted);margin-top:16px}
.skeleton {border-radius:var(--radius-small);background:var(--canvas)}
.skeleton.heading {height:30px;width:55%;margin-bottom:16px}
.skeleton.summary {height:18px;width:70%;margin-bottom:36px}
.chart-placeholder {height:300px}
table {width:100%;table-layout:fixed;border-collapse:collapse;color:var(--ink);font-size:12px}
td,th {padding:10px 8px;border-bottom:1px solid var(--rule);text-align:left;vertical-align:top;overflow-wrap:anywhere}
th {font-weight:var(--weight-medium);color:var(--muted)}
.numeric {text-align:right;font-variant-numeric:tabular-nums}
td a {text-decoration:none}
dialog {padding:0;width:min(820px,calc(100% - 24px));max-height:calc(100dvh - 24px);overflow:auto;border:1px solid var(--control);border-radius:var(--radius-dialog);background:var(--canvas);color:var(--ink);box-shadow:var(--shadow);scroll-padding-top:88px}
dialog::backdrop {background:var(--scrim)}
.dialog-head {position:sticky;top:0;display:flex;justify-content:space-between;align-items:center;gap:16px;padding:16px 24px;border-bottom:1px solid var(--rule);background:var(--paper);z-index:1}
.dialog-body {padding:24px}
.dialog-body>*+* {margin-top:20px}
.privacy-steps {display:flex;flex-wrap:wrap;gap:8px 20px;margin:0;padding:0;list-style-position:inside;font-size:12px;color:var(--muted)}
.privacy-steps li {white-space:nowrap}
.privacy-steps .current {font-weight:600;color:var(--ink)}
.attestation {display:flex;align-items:start;gap:12px;padding:16px;border:1px solid var(--control);border-radius:var(--radius-small);font-size:13px;background:var(--paper)}
.attestation input {margin:2px 0 0}
.dialog-actions {display:flex;flex-wrap:wrap;align-items:center;gap:12px}
.skip-link {position:fixed;left:12px;top:-100px;z-index:5;background:var(--paper);padding:8px}
.skip-link:focus {top:8px}
@media(max-width:900px) {
 .header-inner {gap:12px}
 .insight-header {align-items:start;flex-direction:column}
 .view-switch {align-self:start}
 .filters label {flex-basis:120px}
}
@media(max-width:760px) {
 html {scroll-padding-top:144px}
 .header-inner {display:grid;grid-template-columns:minmax(0,1fr) auto;padding:12px 16px;gap:8px 12px;min-height:0}
 .brand {font-size:15px}
 .theme-control {grid-column:2;grid-row:1;margin-left:0}
 .header-inner>button {grid-column:2;grid-row:2;justify-self:end}
 .app-header nav {grid-column:1;grid-row:2;gap:4px;min-height:44px}
 .app-header nav a {min-height:44px;flex:1;padding:8px;font-size:13px}
}
@media(max-width:600px) {
 main {padding:24px 16px 32px}
 .page-heading {align-items:start;flex-direction:column;gap:12px}
 .page-heading>.button-link {display:none}
 .filters {gap:8px;padding:12px}
 .filters label {flex:1 1 130px}
 button,input,select,.button-link {min-height:44px}
 .insight-header {padding-top:24px}
 #activityCount {font-size:32px}
 .chart-panel {padding:16px}
 .chart-heading {flex-wrap:wrap}
 .time-chart {height:190px;gap:2px}
 .view-switch {width:100%}
 .view-switch button {flex:1;padding:6px;min-height:40px}
 .filter-chip,.result-summary button {min-height:44px}
 .chart-row {grid-template-columns:minmax(0,1fr) 40px;gap:8px}
 .row-bar {grid-column:1/-1;grid-row:2}
 .row-total {grid-column:2;grid-row:1}
 .result-summary {gap:8px}
 .section-heading {align-items:start;flex-direction:column}
 .search-label,.search-label input {width:100%}
 .request-row {grid-template-columns:24px minmax(0,1fr)}
 .request-row>.status {grid-column:2}
 .report-start,.report-entry {align-items:start;flex-direction:column}
 .report-entry .actions {justify-content:start}
 .dialog-head {padding:12px 16px}
 .dialog-body {padding:16px}
 .facts {grid-template-columns:100px minmax(0,1fr)}
 .chart-actions {flex-direction:column}
 .privacy-steps {gap:8px 16px}
 .report-document table,.report-document tbody,.report-document tr {display:block;width:100%}
 .report-document thead {display:none}
 .report-document tr {border-bottom:1px solid var(--rule);padding:8px 0}
 .report-document td {display:grid;grid-template-columns:minmax(0,40%) minmax(0,1fr);gap:12px;border:0;padding:4px 0}
 .report-document td::before {content:attr(data-label);color:var(--muted)}
}
@media(prefers-reduced-motion:no-preference) {
 button,select,input,.button-link,.primary-navigation a,.settings-categories a,.request-card-open,
 .select-option,button::before,.button-link::before {transition:var(--state-transition)}
}
@media(prefers-reduced-motion:reduce) {*,*::before,*::after{animation:none!important;transition:none!important;scroll-behavior:auto!important}}
.report-options {display:grid;grid-template-columns:minmax(0,1.15fr) minmax(0,1fr);gap:24px;margin:24px 0}
.report-options fieldset {min-width:0;margin:0;padding:20px;border:1px solid var(--rule);border-radius:var(--radius);background:var(--paper)}
.report-options legend {font-size:16px;font-weight:600;padding:0 8px}
.prompt-choice {display:flex;align-items:start;gap:12px;padding:14px 12px;margin:8px 0;border:1px solid var(--control);border-radius:var(--radius-small);cursor:pointer}
.prompt-choice:has(input:checked) {background:var(--accent-soft);border-color:var(--accent)}
.prompt-choice input {flex:0 0 auto;width:18px;height:18px;margin:4px 0;accent-color:var(--toggle-on)}
.prompt-choice>span {min-width:0}
.prompt-choice strong {display:block;font-weight:600}
.prompt-choice span span {display:block;color:var(--muted);font-size:14px;margin-top:4px}
.prompt-choice small {font-size:12px;color:var(--accent);margin-left:8px}
.format-choices {display:flex;flex-wrap:wrap;gap:8px;margin:12px 0}
.format-choices label {display:inline-flex;align-items:center;gap:8px;padding:10px 12px;min-height:44px;border:1px solid var(--control);border-radius:var(--radius-pill);cursor:pointer}
.format-choices label:has(input:checked) {background:var(--accent-soft);border-color:var(--accent)}
.report-field {display:block;margin:8px 0}
textarea {width:100%;min-width:0;max-width:100%;padding:12px;border:1px solid var(--control);border-radius:var(--radius-small);font:var(--type-reading)/var(--leading-reading) var(--font);color:var(--ink);background:var(--paper);resize:vertical}
textarea:focus-visible {outline:2px solid var(--focus);outline-offset:3px}
.prompt-comparison {border-top:1px solid var(--rule);margin-top:16px}
.prompt-comparison>summary {font-weight:600;padding:16px 0}
.prompt-pair {display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:20px}
.prompt-pair>div {min-width:0}
.prompt-pair h4 {font-size:14px;margin:0 0 8px}
.prompt-pair mark {background:var(--accent-soft);color:var(--ink);border-bottom:2px solid var(--accent);border-radius:3px}
.prompt-pair mark.mandatory {border-bottom-color:var(--danger)}
.report-frame {display:block;width:100%;height:540px;border:1px solid var(--control);border-radius:var(--radius-small);margin:16px 0;background:var(--paper)}
.report-confirmation {font-weight:600}
@media(max-width:760px) {.report-options,.prompt-pair{grid-template-columns:minmax(0,1fr)}.report-options{gap:16px}.report-options fieldset{padding:16px}.report-frame{height:440px}}
${uxStyles}
.wire-section-nav{display:flex;align-items:stretch;flex-wrap:wrap;gap:0 1.25rem;margin:0 0 1rem;border-bottom:1px solid var(--surface-divider)}
#workspace:has(>#trendsView:not([hidden]),>#reportsView:not([hidden]) #reportSections:not([hidden]))>.page-heading{margin-bottom:var(--space-lg)}
.wire-section-nav>:is(a,button){display:inline-flex;align-items:center;justify-content:flex-start;gap:.5em;min-height:44px;padding:.375em .25em;max-width:100%;box-sizing:border-box;border:0;border-bottom:3px solid transparent;border-radius:0;background:transparent;box-shadow:none;color:var(--muted);font:inherit;text-decoration:none}
.wire-section-nav>:is(a,button){position:relative;isolation:isolate}
.wire-section-nav>:is(a,button)::before{content:"";position:absolute;inset:.55em 0;z-index:-1;pointer-events:none;border-radius:var(--radius-control);background:var(--section-cue,transparent)}
.wire-section-nav>:is(a,button):is([aria-current=page],[aria-current=location]){border-bottom-color:var(--accent);color:var(--ink);font-weight:var(--weight-medium)}
.wire-section-nav>:is(a,button):hover:not(:disabled){--section-cue:var(--hover);background:transparent;color:var(--ink);text-decoration:none}
.wire-section-nav>:is(a,button):active:not(:disabled){--section-cue:var(--accent-pressed);background:transparent}
.wire-section-nav>:is(a,button):not([aria-current=page],[aria-current=location]){border-bottom-color:transparent}
.wire-section-nav>:is(a,button):focus-visible{outline:2px solid var(--focus);outline-offset:-2px}
.wire-section-nav .wire-icon{width:1.125em;height:1.125em;flex:none}
@media(forced-colors:active){.wire-section-nav>:is(a,button):is([aria-current=page],[aria-current=location]){border-bottom-color:Highlight}}
${visualStyles}
${dimensionalChartStyles}
${semanticCueStyles}
${sidebarStyles}
${toolbarStyles}
.reading-section {color:var(--ink);font-size:var(--type-reading);line-height:1.6}
.reading-section>summary {font-size:var(--type-section);line-height:1.4;font-weight:var(--weight-strong);min-height:48px;padding:12px 0}
.supporting>summary,#meaning>summary {font-size:var(--type-reading);line-height:1.5;font-weight:var(--weight-strong);color:var(--ink);min-height:44px;padding:var(--space-sm) 0;align-content:center}
.reading-section p {font-size:var(--type-reading);line-height:1.6;color:var(--ink);max-width:65ch;margin:12px 0}
.chart-actions {display:grid;grid-template-columns:minmax(0,1fr);gap:8px}
.chart-actions>#exploreLink {justify-self:start;font-size:var(--type-small);padding:8px 0}
#meaning {max-width:72rem}
#meaning section+section {margin-top:16px}
#meaning h3 {font-size:var(--type-section);margin:0 0 8px}
#meaning .scope-facts {display:grid;grid-template-columns:minmax(0,max-content) minmax(0,48ch);gap:8px 24px;width:fit-content;max-width:100%;margin:8px 0}
#meaning .scope-facts dt {font-size:var(--type-small);color:var(--muted)}
#meaning .scope-facts dd {margin:0;overflow-wrap:anywhere;font-variant-numeric:tabular-nums}
#meaning .result-definitions {grid-template-columns:repeat(2,minmax(0,36ch));gap:8px 24px;width:fit-content;max-width:100%;margin:12px 0}
#meaning .result-definitions>div {display:grid;grid-template-columns:20px minmax(0,1fr);column-gap:8px;align-content:start}
#meaning .result-definitions dt {grid-column:1/-1}
#meaning .result-definitions dd {grid-column:2;margin:2px 0 0}
#meaning .reading-notes dl {margin:8px 0;font-size:var(--type-reading);line-height:var(--leading-reading);color:var(--ink)}
#meaning .reading-notes dt {font-weight:var(--weight-strong);margin-top:12px}
#meaning .reading-notes dd {margin:2px 0 0;max-width:65ch}
.result-definitions {display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,16rem),1fr));gap:16px 32px;margin:16px 0}
.result-definitions dt,.service-glossary dt {font-weight:var(--weight-strong)}
.result-definitions dd {margin:6px 0 0;max-width:40ch}
@media(max-width:700px) {#meaning .scope-facts,#meaning .result-definitions {grid-template-columns:minmax(0,1fr)}}
.service-definitions .service-glossary {display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:0 40px;margin:8px 0 0}
.glossary-entry {display:flex;flex-wrap:wrap;align-content:start;gap:4px 16px;padding:16px 0;border-bottom:1px solid var(--rule)}
.glossary-entry>dt {flex:1 1 9rem}
.glossary-entry>dd {flex:2 1 16rem;min-width:0}
.service-definitions .service-glossary dd {margin:0;color:var(--ink);font-size:var(--type-reading);line-height:1.6;max-width:48ch}
.service-glossary dt {font-size:var(--type-reading);line-height:1.6;overflow-wrap:anywhere}
.service-evidence-summary {margin-block:16px 24px;max-width:72ch;overflow-wrap:anywhere}
.service-evidence-summary h2 {font-size:var(--type-section)}
.service-evidence-summary p,.service-evidence-summary dl {margin:8px 0;font-size:var(--type-small)}
.service-evidence-summary dl>div {margin-top:12px}
.service-evidence-summary dt {font-weight:var(--weight-strong)}
.service-evidence-summary dd {margin:4px 0 0}
.activity-evidence-context {font:var(--type-small)/1.5 var(--font);color:var(--muted)}
.activity-evidence-context a {display:inline-flex;align-items:center;min-height:44px}
#collectionEvidenceDetails p,#collectionEvidenceDetails .evidence-notes {max-width:80ch;overflow-wrap:anywhere}
#collectionEvidenceDetails .evidence-notes {grid-template-columns:minmax(0,1fr)}
#countTable {container-type:inline-size;max-width:100%;overflow-x:auto;overscroll-behavior-x:contain;padding-bottom:4px}
#countTable:focus-visible {outline:2px solid var(--focus);outline-offset:3px}
#countTable>.list-pager {min-height:0;margin:0 0 6px}
#countTable>p {font-size:var(--type-small);margin:8px 0 0}
.exact-data-table {width:auto;table-layout:auto;font-size:var(--type-small);line-height:1.5}
.exact-data-table .chart-label-column {width:13rem}
.exact-data-table .chart-number-column {width:7.5rem}
.exact-data-table caption {position:sticky;left:0;width:min(80ch,100cqw);max-width:100cqw;text-align:left;color:var(--muted);font-size:var(--type-small);line-height:1.6;padding:0 0 8px}
.exact-data-table :is(td,th) {vertical-align:middle;padding:6px 12px}
.exact-data-table :is(td,th):first-child {min-width:10rem;text-align:left}
.exact-data-table tbody td:first-child {padding:2px 0}
.exact-data-table .numeric {white-space:nowrap;text-align:center;font-variant-numeric:tabular-nums;min-width:6rem}
.exact-data-table thead th {color:var(--ink);font-weight:var(--weight-strong);background:var(--canvas)}
.exact-data-table tfoot {font-weight:var(--weight-strong)}
.exact-data-table tfoot th {color:var(--ink);font-weight:inherit}
.exact-data-table .chart-data-action {width:100%;max-width:20rem;font-size:var(--type-small);min-height:44px;text-align:left;padding:8px 12px;white-space:normal;overflow-wrap:anywhere}
.exact-data-table .chart-data-label {display:block;max-width:20rem;padding:8px 12px;overflow-wrap:anywhere}
.evidence-notes {display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px 48px;padding-left:20px;margin:16px 0 24px;font-size:var(--type-reading);line-height:1.6}
.evidence-notes li {padding-left:4px;max-width:65ch;overflow-wrap:anywhere}
#coverage .collection-tools {padding-top:16px;border-top:1px solid var(--rule);gap:16px}
#coverage .collection-tools :is(label,button,select) {font-size:var(--type-small)}
#coverage .collection-tools .filter-field {flex:1 1 15rem;max-width:18rem}
.scope-choice-help {display:block;font-size:var(--type-small);line-height:1.6;font-weight:var(--weight-regular);color:var(--muted);margin-top:8px}
.context-help-note {font-size:var(--type-small);line-height:1.6;color:var(--muted);max-width:65ch;margin:12px 0}
.section-heading>.filter-field {display:flex;flex-direction:column;gap:4px;min-width:0;max-width:100%}
.section-heading>.filter-field input {width:15rem;max-width:100%;font-size:var(--type-small);line-height:1.5}
@media(max-width:1100px) {
 .glossary-entry>dt,.glossary-entry>dd {flex-basis:100%}
}
@media(max-width:700px) {
 .service-definitions .service-glossary,.evidence-notes {grid-template-columns:minmax(0,1fr)}
}
${metadataStyles}
${selectStyles}
.viewing-context {padding:12px 0 16px;margin-bottom:12px;border-bottom:1px solid var(--rule);font-size:var(--type-reading);color:var(--muted)}
.viewing-context .inline-metadata {font-size:inherit;line-height:1.6}
.viewing-context .metadata-item:first-child {color:var(--ink);font-weight:600}
.viewing-context .context-source {margin:6px 0 0;overflow-wrap:anywhere}
.context-return {margin-top:8px}
.recorded-results {display:flex;flex-wrap:wrap;align-items:baseline;gap:4px 12px;margin-top:8px;font-size:var(--type-small);line-height:var(--leading-ui);color:var(--ink)}
.recorded-results .result-unit {font-weight:var(--weight-medium);font-variant-numeric:tabular-nums}
.recorded-result {display:inline-flex;align-items:center;gap:4px;max-width:100%;padding:3px 8px;border-radius:var(--radius-pill);background:color-mix(in srgb,var(--cue-color,var(--muted)) 8%,var(--paper));font-size:var(--type-caption);line-height:var(--leading-caption);font-variant-numeric:tabular-nums}
.recorded-result:not(.result-link) {box-shadow:inset 0 0 0 1px var(--cue-color,var(--control))}
.recorded-result-label {min-width:0;overflow-wrap:anywhere;text-transform:none;font-weight:var(--weight-strong);letter-spacing:normal}
.result-explanation {min-width:0;overflow-wrap:anywhere}
.result-status {display:inline-flex;align-items:center;gap:6px;max-width:100%;font:var(--weight-regular) var(--type-reading)/1.5 var(--font);color:var(--cue-color,var(--muted))}
.result-status>.wire-icon {flex:none;width:16px;height:16px}
.result-status>span {min-width:0;overflow-wrap:anywhere}
.call-reason-list {display:block;list-style:disc;margin:0;padding:0;padding-inline-start:1.5em;min-width:0;max-width:100%;color:var(--ink)}
.call-reason-item {display:list-item;min-width:0;overflow-wrap:anywhere;white-space:pre-line}
.call-reason-item+.call-reason-item {margin-top:4px}
.call-reason-item::marker {color:var(--muted);font-size:.75em}
.call-reason-label {color:var(--muted)}
.result-explained .recorded-result-label {white-space:nowrap}
.recorded-result.result-explained {align-items:flex-start}
.recorded-result.result-explained>.wire-icon {margin-block-start:max(0px,calc((1lh - 16px)/2))}
.result-unavailable {color:var(--muted)}
.recorded-result .wire-icon {width:16px;height:16px;flex:0 0 16px}
.recorded-result .wire-icon[data-lucide-icon=info] {width:16px;height:16px;flex-basis:16px}
.result-with-heading {align-items:start;gap:6px 16px}
.result-description {min-width:0;flex:0 1 22rem}
.result-heading {display:block;font-weight:var(--weight-strong)}
.result-with-heading .result-unit {display:block;font-size:var(--type-small);font-weight:var(--weight-regular);color:var(--muted)}
.result-values {display:flex;flex-wrap:wrap;align-items:start;gap:6px;min-width:0;max-width:100%;flex:1 1 10rem}
.result-evidence-note,.result-missing-api {font-size:var(--type-small);color:var(--muted);line-height:var(--leading-ui)}
.action-fields {display:grid;grid-template-columns:fit-content(8rem) minmax(0,1fr);align-items:baseline;gap:8px 16px;margin:12px 0 0;font-size:var(--type-reading);line-height:var(--leading-ui);font-weight:var(--weight-regular);min-width:0;max-width:100%}
.action-fields dt,.action-field-label {font-size:var(--type-small);color:var(--muted);font-weight:var(--weight-regular);overflow-wrap:anywhere}
.action-fields dd {margin:0;min-width:0;overflow-wrap:anywhere}
.action-tool-heading {display:flex;flex-wrap:wrap;align-items:baseline;gap:4px 12px}
.action-fields .path-attribution {font-size:var(--type-small);color:var(--muted)}
.api-result-entry+.api-result-entry {border-top:1px solid var(--rule);padding-top:12px;margin-top:12px}
.request-outcome .returned-api-details {margin-top:12px}
@media(max-width:600px) {
 .result-description {flex-basis:100%}
 .action-fields {grid-template-columns:minmax(0,1fr);gap:2px}
 .action-fields dd+dt {margin-top:6px}
}
.request-row {grid-template-columns:24px minmax(0,1fr)}
.request-row .request-link,.report-entry .request-link,.context-return .request-link {white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.full-request-results {border-top:1px solid var(--rule);margin-top:16px;padding-top:16px}
.full-request-results h3 {font-size:var(--type-reading)}
.full-request-results .context-help-note {font-size:var(--type-small)}
.journey-item .action-context {font-size:var(--type-small);margin:8px 0;color:var(--muted)}
.report-matching-context {border-top:1px solid var(--rule);padding-top:8px;margin-top:12px}
.report-entry>div:first-child {max-width:100%;align-self:stretch}
.list-summary {font-size:var(--type-small);color:var(--muted);max-width:80ch}
.session-label {font-size:var(--type-small);font-weight:400;color:var(--muted)}
.copilot-chat-name {color:var(--copilot-chat-title);overflow-wrap:anywhere}
.result-unit {min-width:0;overflow-wrap:anywhere}
.session-id {font-size:var(--type-small);color:var(--muted);overflow-wrap:anywhere}
.page-heading #pageIdentity {margin:0 0 4px}
#pageProject {display:flex;flex-wrap:wrap;align-items:baseline;gap:4px 16px}
#pageProject p {margin:8px 0 0}
.source-reference {font-size:var(--type-caption);color:var(--muted);overflow-wrap:anywhere}
#pageProject .source-header-details {margin:0;border:0;min-width:0}
#pageProject .source-header-details>summary {min-height:44px;color:var(--muted);font-size:var(--type-caption)}
#pageProject .source-header-details[open] {flex-basis:100%}
#pageProject .source-header-details .facts {max-width:72ch;margin-top:0}
@media(max-width:600px) {
 #pageProject .source-header-details .facts {grid-template-columns:minmax(0,1fr);gap:4px}
 #pageProject .source-header-details .facts dd {margin-bottom:12px}
}
.session-analysis {padding:0 0 20px;margin-bottom:12px;border-bottom:1px solid var(--rule)}
.session-analysis .recorded-results {margin-top:16px}
.session-scope,.session-coverage {font-size:var(--type-small);line-height:1.6;margin:12px 0;color:var(--muted)}
.result-link {position:relative;isolation:isolate;min-height:max(44px,calc(1lh + 24px));padding:12px 8px;gap:4px;border-radius:var(--radius-pill);background:transparent;text-decoration:none;touch-action:manipulation}
.result-link::before {content:"";position:absolute;inset:10px 0;z-index:-1;border:1px solid var(--cue-color,var(--control));border-radius:inherit;background:color-mix(in srgb,var(--cue-color,var(--muted)) 8%,var(--paper))}
.result-link:is(:hover,:focus-visible,:active) {background:transparent;text-decoration:none}
.result-link:is(:hover,:focus-visible)::before {background:color-mix(in srgb,var(--cue-color,var(--muted)) 10%,var(--paper))}
.result-link:active::before {background:color-mix(in srgb,var(--cue-color,var(--muted)) 10%,var(--paper));box-shadow:inset 0 0 0 1px var(--cue-color,var(--control))}
.matched-action {display:grid;gap:8px;padding:16px 0;border-top:1px solid var(--rule);font-size:var(--type-reading);overflow-wrap:anywhere}
.matched-action h3 {margin:0}
.matched-action>:is(p,.action-fields) {margin:0}
.call-heading {display:grid;gap:var(--space-sm);min-width:0}
.call-heading>.action-heading,.call-heading h3,.call-outcome-row>:is(.recorded-results,.call-duration) {margin:0}
.call-outcome-row {display:flex;flex-wrap:wrap;align-items:center;gap:var(--space-xs) var(--space-lg);min-width:0}
.call-outcome-row>.call-duration {min-width:0;overflow-wrap:anywhere}
.call-heading .result-inline {display:inline-flex;flex:0 1 auto}
.call-heading .recorded-result-label {text-transform:none;letter-spacing:0}
.call-api-summary {align-items:center}
.matched-action .full-text-actions {margin-top:0}
.matched-action .action-purpose {margin:8px 0}
.matched-action .action-error {color:var(--danger)}
.matched-action>.text-link,.session-analysis>.text-link {display:inline-flex;align-items:center;min-height:44px}
.call-duration {font-variant-numeric:tabular-nums}
${reportJourneyStyles}
.report-draft-trigger>span {min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
:root {
 --report-action-ink:color-mix(in srgb,var(--accent) 46%,var(--ink));
 --report-action-face:color-mix(in srgb,var(--accent-fill) 17%,var(--paper));
 --report-action-edge:color-mix(in srgb,var(--accent) 72%,var(--control));
 --report-action-hover:color-mix(in srgb,var(--accent-fill) 24%,var(--paper));
 --report-action-pressed:color-mix(in srgb,var(--accent-fill) 29%,var(--paper));
 --report-remove-face:color-mix(in srgb,var(--muted) 30%,var(--paper));
}
.reader-section-jumps:has(.report-draft-trigger)>button{flex:none}
.wire-section-nav.reader-section-jumps>.report-draft-trigger{min-width:0;max-width:min(24em,100%);color:var(--report-action-ink)}
.reader-section-jumps>.report-draft-trigger>.wire-icon{color:var(--accent)}
/* Hidden interactions: the Hidden tab beside Results and Guide, the line a hidden row folds into and the tab's rows.
   Both reuse the glance row's grid, so their columns, edges and the Restore control line up with Results and its Hide. */
.card-visibility-actions{display:flex;align-items:center;flex-wrap:wrap;gap:var(--space-sm)}
.card-visibility-actions[hidden]{display:none}
#analyzeHiddenSection .hidden-tab-count{color:var(--muted);font-weight:var(--weight-regular)}
#analyzeHiddenSection[aria-current] .hidden-tab-count{color:inherit}
:root[data-hidden-tab] :is(#homeView .analyze-chart-grid,#analyzeUsage,#percentageCharts,#frontendBreakdowns,#analyzeResultCommands,#activityPager,#homeView .chart-actions,#activityListContext>:is(.usage-sort,.analyze-widget-toggle),#activityList>.problem-message-group){display:none!important}
.hidden-tab-note{grid-column:1/-1;margin:0;color:var(--muted);font:var(--type-small)/1.5 var(--font);max-width:68ch}
#activityList .card-glance.hidden-slim{background:var(--canvas)}
#activityList .card-glance :is(.hidden-glance-row,.hidden-glance-row:hover){cursor:default;background:transparent}
.hidden-slim .card-glance-when .hidden-slim-label{display:inline-flex;align-items:center;gap:6px;color:var(--ink);font-weight:var(--weight-medium)}
.hidden-slim .card-glance-when .hidden-slim-label>.wire-icon{flex:none;width:var(--icon-size-small);height:var(--icon-size-small)}
.hidden-slim-where{display:flex;align-items:center;flex-wrap:wrap;gap:var(--space-xs) var(--space-sm);margin:0;color:var(--muted);font:var(--type-small)/1.5 var(--font)}
.hidden-glance-prompt{margin:0;color:var(--muted);font:var(--type-small)/1.5 var(--font)}
.hidden-place-chip{display:inline-flex;align-items:center;gap:6px;min-height:32px;padding:0 var(--pill-inset);border:1px solid var(--pill-border);border-radius:var(--radius-pill);background:var(--pill-fill);color:var(--pill-ink);font:var(--weight-medium) var(--type-small)/1 var(--font);text-decoration:none;white-space:nowrap}
.hidden-place-chip:hover{background:var(--pill-hover);text-decoration:none}
.hidden-place-chip:active{background:var(--pill-pressed)}
.hidden-place-chip:focus-visible{outline:2px solid var(--focus);outline-offset:2px}
.hidden-place-chip>.wire-icon{width:16px;height:16px;flex:none}
.hidden-where-link{color:var(--accent);font-weight:var(--weight-medium);text-decoration:underline;text-decoration-color:color-mix(in srgb,currentColor 40%,transparent);text-underline-offset:3px}
.hidden-where-link:hover{text-decoration-color:currentColor}
.hidden-restored .card-glance-prompt{align-content:center}
@container (max-width:52rem){.hidden-slim .card-glance-outcome:empty{display:none}}
.hidden-reader-where{justify-content:center;margin-block:var(--space-md) var(--space-sm)}
#cardVisibilityActions>.hidden-restore-all{min-height:44px;margin-inline-end:var(--space-sm);padding:0;border:0;background:none;box-shadow:none;color:var(--muted);font:var(--type-small)/1.5 var(--font);text-decoration:underline;text-decoration-color:color-mix(in srgb,currentColor 40%,transparent);text-underline-offset:3px;white-space:nowrap}
#cardVisibilityActions>.hidden-restore-all::before{content:none}
:root[data-hidden-tab] #activityView>#activityListContext>#activityListSummary{grid-column:1;grid-row:1}
:root[data-hidden-tab] #activityView>#activityListContext>#cardVisibilityActions{grid-column:2/-1;grid-row:1;justify-content:flex-end;margin-inline-start:var(--space-sm)}
:root[data-hidden-tab] #activityView>#activityListContext>.hidden-tab-note{grid-row:2}
#cardVisibilityActions>.hidden-restore-all:hover{color:var(--ink);text-decoration-color:currentColor}
#cardVisibilityActions>.hidden-restore-all:focus-visible{outline:2px solid var(--focus);outline-offset:2px;border-radius:var(--radius-control)}
.card-restored .card-glance-row{animation:wire-restored 2.4s cubic-bezier(.2,0,0,1)}
@keyframes wire-restored{from{background:var(--accent-soft)}to{background:transparent}}
.hidden-place-flash{animation:wire-place-flash 1.4s cubic-bezier(.2,0,0,1)}
@keyframes wire-place-flash{0%,35%{--section-cue:var(--accent-soft)}100%{--section-cue:transparent}}
::view-transition-group(*){animation-duration:260ms;animation-timing-function:cubic-bezier(.2,0,0,1)}
::view-transition-old(root),::view-transition-new(root){animation-duration:180ms}
@media(prefers-reduced-motion:reduce){.card-restored .card-glance-row{animation:none;background:var(--accent-soft)}.hidden-place-flash{animation:none}}
.hidden-report-card{display:flex;align-items:center;gap:var(--space-sm);padding:var(--space-lg);color:var(--muted)}
#reportStage3[data-cards-covered]{display:none!important}
#activityList .card-reading-actions>.report-draft-trigger::before{content:"";display:block;position:absolute;inset:calc((100% - 2em)/2) 0;z-index:-1;pointer-events:none;border-radius:var(--radius-control);background:var(--report-action-face);border:1px solid var(--report-action-edge)}
#activityList .card-reading-actions>.report-draft-trigger:is(:hover,:focus-visible,[aria-expanded=true])::before{background:var(--report-action-hover)}
#activityList .card-reading-actions>.report-draft-trigger:active::before{background:var(--report-action-pressed)}
#activityList .card-reading-actions>.report-draft-trigger>.wire-icon{width:1.125em;height:1.125em;flex:none}
.report-draft-picker .draft-choice::before{display:none}
.report-draft-picker .draft-choice:active{color:var(--ink);background:var(--pill-pressed);text-decoration:none}
.report-draft-picker{position:fixed;inset:auto;margin:0;width:min(21rem,calc(100vw - 16px));max-height:calc(100dvh - 16px);overflow:auto;box-sizing:border-box;padding:8px;border:1px solid var(--control);border-radius:var(--radius);color:var(--ink);background:var(--paper);box-shadow:var(--surface-shadow)}
.report-draft-picker h2{margin:3px 4px 8px;color:var(--ink);font:var(--weight-medium) var(--type-body)/1.45 var(--font)}
.report-draft-picker .draft-search-label,.report-draft-picker form label{font:var(--type-small)/1.4 var(--font);color:var(--muted)}
.report-draft-picker .draft-search-label{display:block;margin:0 4px 4px}
:root .report-draft-picker input.search-capsule-input,:root .report-draft-picker form input{box-sizing:border-box;width:100%;min-height:2.125rem;height:2.125rem;font:var(--type-small)/1.4 var(--font);padding-block:3px}
.report-draft-picker .search-capsule{--pill-height:2.125rem}
.report-draft-picker .draft-picker-status{margin:6px 4px;color:var(--muted);font:var(--type-small)/1.45 var(--font)}
.draft-picker-footer,.draft-create-actions{display:flex;flex-wrap:wrap;align-items:center;gap:4px 10px}
.draft-picker-footer{justify-content:space-between;border-top:1px solid var(--surface-divider);margin-top:5px;padding-top:3px}
.draft-picker-footer .text-link{margin-inline-start:auto;display:inline-flex;align-items:center;min-height:36px;padding-inline:4px;font-size:var(--type-small)}
.draft-picker-footer>button{display:inline-flex;align-items:center;gap:5px}.draft-picker-footer>button .wire-icon{width:1em;height:1em}
.report-draft-options{max-height:min(16rem,45dvh);overflow:auto;overscroll-behavior:contain}
.report-draft-picker .draft-choice{display:flex;align-items:center;gap:8px;width:100%;min-height:44px;padding:6px 8px;border:0;background:transparent;color:var(--ink);font:var(--type-small)/1.45 var(--font);text-align:start;overflow-wrap:anywhere}
.report-draft-picker .draft-choice:is(:hover,:focus-visible){background:var(--hover)}
.draft-choice>.wire-icon{width:16px;height:16px;flex:none}.draft-choice>small{margin-inline-start:auto;color:var(--muted)}
.report-draft-picker form:not([hidden]),.report-draft-picker form label{display:grid;gap:4px}
.report-draft-picker form>button{justify-self:start}
.report-draft-picker form label{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
:root .report-draft-picker form input{width:min(17ch,100%);padding-inline:8px;min-height:2rem;height:2rem}
.report-draft-confirmation{position:fixed;bottom:16px;left:50%;transform:translateX(-50%);width:max-content;max-width:calc(100vw - 24px);z-index:100;display:flex;align-items:center;gap:.55em;padding:8px 12px;border:1px solid var(--accent-fill);border-radius:var(--radius-control);background:var(--accent-fill);color:var(--on-accent);box-shadow:0 2px 8px color-mix(in srgb,var(--ink) 13%,transparent);font:var(--weight-medium) var(--type-small)/1.45 var(--font);pointer-events:none;overflow-wrap:anywhere}
.report-draft-confirmation[data-membership=removed]{background:var(--report-remove-face);color:var(--ink);border-color:var(--control)}
.report-draft-confirmation>.wire-icon{width:1.2em;height:1.2em;flex:none}
.report-draft-confirmation[data-membership=added]{pointer-events:auto;gap:2px;padding:2px 4px;max-width:min(34rem,calc(100vw - 24px));font-size:var(--type-body)}
.report-draft-confirmation button{display:inline-flex;align-items:center;gap:8px;min-height:44px;min-width:0;max-width:100%;color:inherit;background:none;border:0;box-shadow:none;font:inherit;text-align:start}
.report-draft-confirmation button::before{display:none}
.report-draft-confirmation .draft-confirmation-open{padding:4px 8px}
.report-draft-confirmation .draft-confirmation-open>.wire-icon,.report-draft-confirmation .draft-confirmation-dismiss>.wire-icon{width:1.2em;height:1.2em;flex:none}
.report-draft-confirmation .draft-confirmation-label{white-space:nowrap;text-decoration:underline;text-underline-offset:3px}
.report-draft-confirmation .draft-confirmation-dismiss{flex:none;min-width:36px;padding:4px;justify-content:center}
.report-draft-confirmation button:is(:hover,:focus-visible){color:inherit;background:color-mix(in srgb,currentColor 12%,transparent)}
.report-draft-confirmation button:focus-visible{outline:2px solid currentColor;outline-offset:-2px}
@media(forced-colors:active){#activityList .card-reading-actions>.report-draft-trigger::before{background:ButtonFace;border-color:ButtonText}.report-draft-confirmation[data-membership]{background:Canvas;color:CanvasText;border-color:CanvasText}}
@media(max-width:430px){.wire-section-nav.reader-section-jumps:has(.report-draft-trigger){column-gap:2px}.wire-section-nav.reader-section-jumps>.report-draft-trigger:has(+button){margin-inline-end:6px}}
${settingsStyles}
${periodFlowStyles}
${textAccessStyles}
${messageMarkdownStyles}
${percentageChartStyles}
${contextualActionStyles}
${homeResultFilterStyles}
${promptAuthorStyles}
.button-link,.full-text-toggle,.view-switch button,
.result-summary .result-with-help>button:not(.ux-help),.filter-chip,.format-choices label,
.report-step,.request-actions button:not(.ux-help,.ux-copy),.contextual-actions button:not(.ux-help,.ux-copy),
.report-stage-actions button:not(.ux-help,.ux-copy),.report-entry .actions button:not(.ux-help,.ux-copy),
.report-review-body .dialog-actions button:not(.ux-help,.ux-copy),.report-save-body button:not(.ux-help,.ux-copy),
.settings-actions button:not(.ux-help,.ux-copy),.search-input-row button,#checkActivity,#clearActivitySearch {
 border-radius:var(--action-radius,var(--radius-control));overflow-wrap:anywhere;
}
.request-actions button:not(.ux-help,.ux-copy),.report-review-body .dialog-actions button:not(.ux-help,.ux-copy),
.report-save-body button:not(.ux-help,.ux-copy),#clearActivitySearch {min-height:var(--pill-height)}
#activityPager,.list-pager {justify-content:start;margin:12px 0;min-height:44px}
.list-pager>span {margin-right:auto}
.list-pager button {min-height:44px}
.report-selection-list {max-height:none;overflow:visible}
.report-request-page {max-height:360px;overflow-y:auto;overscroll-behavior-y:contain}
.report-request-page:focus-visible {outline:2px solid var(--focus);outline-offset:3px}
.report-selection-list .report-entry {padding:16px 0}
.journey-pages>.pager {margin-bottom:20px}
.journey-pages .journey {margin-top:0}
${textAction},${textAction}:is(:hover,:active,:disabled,[aria-pressed]) {
 position:relative;isolation:isolate;min-height:max(44px,calc(1lh + 24px));
 padding:12px calc(var(--pill-inset) + var(--action-progress-inset,0px));border:0;background:transparent;box-shadow:none;
}
${textAction}::before {
 content:"";position:absolute;inset:var(--control-face-inset) 0;z-index:-1;pointer-events:none;
 border:1px solid var(--pill-border);border-radius:inherit;background:var(--pill-fill);box-shadow:var(--action-shadow,var(--control-shadow));
}
${textAction}:hover:not(:disabled)::before {background:var(--pill-hover);border-color:var(--pill-hover-border,var(--control))}
${textAction}:active:not(:disabled)::before {background:var(--pill-pressed)}
${textAction}[aria-pressed=true]::before {background:var(--accent-soft);border-color:var(--control)}
${textAction}:not(.primary,.quiet,.danger,.chat-details-kept,[data-prompt-mode],[data-decision-action]):hover:not(:disabled)::before {border-color:var(--ink)}
${textAction}:disabled::before {background:transparent;border-color:var(--rule);box-shadow:none}
${textAction}.quiet:disabled::before {border-color:transparent}
.number-field {position:relative;display:inline-grid;isolation:isolate;align-items:center;inline-size:max(3.75rem,calc(var(--number-digits,2)*1ch + 2.25rem));min-height:44px;flex:none}
.number-field::before {content:"";position:absolute;inset:var(--control-face-inset) 0;z-index:-1;pointer-events:none;border:1px solid var(--control);border-radius:var(--radius-control);background:var(--paper);transition:var(--control-paint-transition)}
.number-field input[type=number] {position:relative;inline-size:100%;min-width:0;min-height:44px;margin:0;padding:12px 8px;border:0;background:transparent;box-shadow:none;font:var(--type-control)/var(--leading-control) var(--font);font-variant-numeric:tabular-nums}
.number-field input:focus-visible {outline:none}
.number-field:has(input:focus-visible)::before {outline:2px solid var(--focus);outline-offset:2px}
.number-field:has(input:enabled):hover::before {border-color:var(--ink)}
.number-field:has(input:disabled)::before {background:transparent;border-color:var(--rule)}
.number-field input:disabled {color:var(--muted)}
@media(prefers-reduced-motion:reduce) {.number-field::before {transition:none}}
@media(forced-colors:active) {
 .number-field::before {border-color:ButtonText;background:Canvas}
 .number-field:has(input:disabled)::before {border-color:GrayText}
 .number-field:has(input:focus-visible)::before {outline-color:Highlight}
}
@media(max-width:500px) {
 .recorded-results {gap:6px 14px}
 .recorded-results .result-unit {flex-basis:100%}
}
#activityView>.section-heading {justify-content:start}
#activityView>.section-heading>.filter-field {margin-inline-start:auto}
.analyze-result-actions {display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px 16px;margin-block:12px}
.analyze-result-actions .report-selection-bar {margin:0}
#activityList>.activity-card {container-type:inline-size;padding:16px 8px;border:0;border-bottom:1px solid transparent;border-radius:var(--radius-small);background:var(--paper);margin-top:16px}
#activityList>.activity-card[data-detail-active] {outline:1px solid var(--control);outline-offset:-1px}
#activityList>.request-row {display:block;padding:0}
.request-card-open:not(.card-evidence-link) {--request-card-inset:20px;display:block;min-height:44px;padding:var(--request-card-inset);color:var(--ink);border-inline-start:3px solid transparent;border-radius:inherit}
.request-row[data-detail-active]>.request-card-open {border-inline-start-color:var(--accent);background:var(--accent-soft)}
.request-card-origin {font:var(--weight-medium) var(--type-small)/var(--leading-ui) var(--font);max-width:none;margin-bottom:8px}
.request-card-prompt {font:var(--type-reading)/var(--leading-reading) var(--font);max-width:none;overflow-wrap:anywhere}
.request-card-prompt[data-card-preview] {white-space:pre-wrap;overflow-wrap:anywhere}
.recorded-category {display:flex;flex-wrap:wrap;align-items:baseline;gap:6px 20px;min-width:0;font:var(--type-small)/var(--leading-ui) var(--font)}
.recorded-category-field {display:flex;flex-wrap:wrap;align-items:baseline;gap:4px 12px;min-width:0;max-width:100%}
.recorded-category-label {color:var(--muted)}
.service-availability {display:inline;overflow-wrap:anywhere;color:var(--muted)}
.recorded-category>.service-availability {flex-basis:100%}
.service-identity {display:inline;overflow-wrap:anywhere}
.service-identity>.identity-list+.service-availability {margin-inline-start:.5em}
.recorded-category .service-cue {--cue-icon-size:20px;align-items:baseline;font:inherit;line-height:inherit}
.recorded-category .service-cue>.wire-icon {align-self:flex-start}
.service-label-list {display:flex;flex-wrap:wrap;align-items:baseline;gap:6px 12px;list-style:none;padding:0;margin:0;min-width:0;max-width:100%}
.service-label-list>li {display:flex;align-items:baseline;min-width:0;max-width:100%}
.request-card-categories {margin-top:16px}
.request-card-problem {display:grid;gap:6px;margin-top:12px;min-width:0;font:var(--type-small)/1.5 var(--font)}
.returned-coverage {display:block;margin:6px 0 0;max-width:none;color:var(--muted);font:var(--weight-regular) var(--type-reading)/1.5 var(--font)}
.request-card-summary {display:flex;flex-wrap:wrap;align-items:baseline;gap:4px 16px;margin-top:12px;font-size:var(--type-caption);line-height:var(--leading-ui);color:var(--muted)}
.request-card-cause {flex-basis:100%;min-width:0;color:var(--ink)}
.read-in-place {container-type:inline-size}
.read-in-place[data-detail-active] .card-reading-body,.read-in-place[data-detail-active] .card-reading-actions {background:var(--accent-soft)}
.card-reading-body {display:grid;grid-template-columns:minmax(0,1.35fr) minmax(17em,.85fr);gap:clamp(16px,3vw,48px);align-items:start;padding:16px var(--card-reading-inset) 0}
.card-reading-body:has(>.card-reading-details) {grid-template-columns:minmax(0,1fr) minmax(18rem,28rem);gap:clamp(16px,2vw,32px);padding-block-end:12px}
.card-identities .request-card-source {display:inline-flex;align-items:baseline;gap:6px;min-width:0}
.card-identities .request-card-source>.wire-icon {flex:none;width:1rem;height:1rem;align-self:flex-start;margin-block-start:calc((1lh - 1rem) / 2)}
.card-reading-details {display:grid;align-content:start;gap:12px;min-width:0}
.card-reading-details>.card-identities {padding:0;border:0}
.card-reading-details>.card-reading-actions {padding:0;justify-content:flex-start}
.card-reading-details .card-reading-actions>.card-panel-link {margin-inline-start:0}
.card-request-context {min-width:0;max-width:78ch;display:grid;align-content:start;gap:8px}
.card-request-context .request-card-summary {margin:0;gap:4px 12px}
:is(.card-request-context .request-card-summary,.card-orientation):empty {display:none}
.card-metadata {--author-icon-size:max(var(--icon-size-small),calc(1.05 * var(--type-small)));--author-gutter:calc(var(--author-icon-size) + 6px);display:flex;flex-wrap:wrap;align-items:baseline;gap:2px 14px;padding-inline-start:var(--author-gutter);min-width:0;color:var(--muted);font:var(--type-caption)/var(--leading-ui) var(--font)}
.card-orientation {display:flex;align-items:center;flex-wrap:wrap}
.card-metadata .request-card-author,.card-outcome {display:inline-flex;align-items:center;gap:6px;max-inline-size:100%;font-size:var(--type-small);line-height:var(--leading-body)}
.card-metadata .request-card-author {align-items:baseline;margin-inline-start:calc(-1 * var(--author-gutter));font-weight:var(--weight-strong);color:var(--ink)}
.author-option-value,.reader-prompt-origin {display:inline-flex;align-items:center;gap:6px;max-inline-size:100%}
.card-metadata .wire-icon {width:var(--author-icon-size);height:var(--author-icon-size);align-self:center;flex:none}
.card-outcome-face>.wire-icon,.author-option-value>.wire-icon,.reader-prompt-origin>.wire-icon {width:max(var(--icon-size-small),1.05em);height:max(var(--icon-size-small),1.05em);flex:none}
.author-option-value>.wire-icon,.reader-prompt-origin>.wire-icon {color:var(--prompt-author-ink,currentColor)}
#requestContent .reader-prompt-origin {color:var(--ink);font-weight:var(--weight-strong)}
#requestContent .reader-call-summary .result-tone-success .result-status,#requestContent .reader-call-summary.result-tone-success {color:var(--tool-positive)}
#requestContent .reader-call-summary .result-tone-failure .result-status,#requestContent .reader-call-summary.result-tone-failure {color:var(--tool-negative)}
#requestContent .reader-call-summary .recorded-result:is(.success,.failure):not(.result-explained) {color:var(--call-status-ink)}
.reader-call-summary .success {--call-status-ink:var(--tool-positive)}
.reader-call-summary .failure {--call-status-ink:var(--tool-negative)}
:is([data-result-layer=tool] .result-tone-success,.wire-search-outcome[data-result-layer=tool].result-tone-success) {--cue-color:var(--tool-positive)}
:is([data-result-layer=tool] .result-tone-failure,.wire-search-outcome[data-result-layer=tool].result-tone-failure) {--cue-color:var(--tool-negative)}
:is([data-result-layer=reported-api] .result-tone-failure,.wire-search-outcome[data-result-layer=reported-api].result-tone-failure) {--cue-color:var(--screen-returned-issue)}
#homeView[data-result-layer=tool],#percentageCharts[data-layer=tool] {
 --chart-teal-label:var(--tool-positive);--chart-teal-top:var(--tool-positive-mark);--chart-teal-mid:var(--tool-positive-mark);--chart-teal-base:var(--tool-positive-mark);--chart-teal-side:var(--tool-positive-mark);--chart-teal-cap:var(--tool-positive-mark);
 --chart-pink-label:var(--tool-negative);--chart-pink-top:var(--tool-negative-mark);--chart-pink-mid:var(--tool-negative-mark);--chart-pink-base:var(--tool-negative-mark);--chart-pink-side:var(--tool-negative-mark);--chart-pink-cap:var(--tool-negative-mark);
}
#homeView[data-result-layer=reported-api],#percentageCharts[data-layer=reported-api] {
 --chart-pink-label:var(--screen-returned-issue);--chart-pink-top:var(--outcome-returned-mark);--chart-pink-mid:var(--outcome-returned-mark);--chart-pink-base:var(--outcome-returned-mark);--chart-pink-side:var(--outcome-returned-mark);--chart-pink-cap:var(--outcome-returned-mark);
}
#requestContent .reader-call-summary>.wire-icon {inline-size:1em;block-size:1em;vertical-align:-.13em}
.card-metadata [data-prompt-actor]>.wire-icon {color:var(--prompt-author-ink)}
/* An archived or deleted chat: a quiet outlined tag beside the author, the chat name or a filter caption. */
.chat-state-tag {display:inline-flex;align-items:center;gap:5px;padding:1px 8px 1px 6px;border:1px solid var(--rule);border-radius:999px;background:color-mix(in srgb,var(--muted) 8%,transparent);color:var(--ink);font-size:var(--type-caption);font-weight:var(--weight-medium);line-height:1.45;white-space:nowrap;vertical-align:baseline}
.chat-state-tag>.wire-icon,.card-metadata .chat-state-tag>.wire-icon {flex:none;width:var(--icon-size-small);height:var(--icon-size-small);color:var(--muted)}
.card-metadata .chat-state-tag {align-self:center}
.reader-chat-state {margin:0;color:var(--muted);font-size:var(--type-small);line-height:1.5;max-width:62ch}
@media(forced-colors:active) {.chat-state-tag {border-color:CanvasText}}
/* The pill keeps its words on one line when it fits; the action moves below it instead of squeezing it. */
.card-outcome {justify-self:start;flex-wrap:wrap;row-gap:var(--space-xs);font-weight:var(--weight-regular);overflow-wrap:anywhere}
.card-orientation .card-outcome {min-height:44px}
.card-outcome-face {display:inline-flex;align-items:center;gap:6px;padding:3px 8px;border:1px solid currentColor;border-radius:6px;font:inherit}
.card-outcome.result-tone-success {color:var(--tool-positive)}
.card-outcome.card-failure {color:var(--tool-negative);text-underline-offset:3px}
.card-outcome:is(.result-tone-success,.result-tone-failure) .card-outcome-face {
 background:color-mix(in srgb,currentColor var(--outcome-tint),var(--context-paper));
 border-color:color-mix(in srgb,currentColor 85%,var(--context-paper))
}
.card-orientation .result-tone-unknown {color:var(--unknown)}
.card-orientation .result-tone-other {color:var(--muted)}
.card-orientation .result-tone-partial {color:var(--warning)}
/* Glance row: when, who and source | the prompt | the outcome with Ask the WIRE agent | Hide. The whole row opens the reader. */
#activityList>.activity-card.card-glance {padding:0}
.card-glance-row {position:relative;display:grid;grid-template-columns:minmax(8.5rem,10rem) minmax(0,1fr) minmax(13rem,max-content) 44px;gap:var(--space-sm) var(--space-xl);align-items:start;padding:var(--space-md) var(--space-sm) var(--space-md) var(--space-xl);border-radius:inherit;cursor:pointer}
/* One reader link lies under the whole row, like a search result row; the outcome, Ask and Hide sit above it. */
.card-glance-open {position:absolute;inset:0;z-index:0;border-radius:inherit}
.card-glance-open:focus-visible {outline:2px solid var(--focus);outline-offset:-2px}
.card-glance :is(.card-glance-when,.card-glance-prompt,.card-glance-outcome,.card-glance-tail) {position:relative;z-index:1}
.card-glance-row:hover {background:var(--hover)}
.card-glance[data-detail-active] .card-glance-row {background:var(--accent-soft)}
.card-glance-when {display:grid;justify-items:start;gap:2px;min-width:0;padding-block-start:var(--space-sm);color:var(--muted);font:var(--type-small)/1.5 var(--font)}
.card-glance-when>* {white-space:nowrap}
.card-glance-when>.request-card-time {white-space:normal}
.card-glance-when .request-card-moment {white-space:nowrap}
.card-glance-when .request-card-time {color:var(--ink);font-weight:var(--weight-regular)}
.card-glance-when :is(.request-card-author,.request-card-source) {display:inline-flex;align-items:flex-start;gap:6px}
.card-glance-when .request-card-author {color:var(--ink)}
/* The glyph sits on the label's first line, so a wrapped label keeps its icon beside its first words. */
.card-glance-when :is(.request-card-author,.request-card-source)>.wire-icon {flex:none;width:var(--icon-size-small);height:var(--icon-size-small);margin-block-start:calc((1lh - var(--icon-size-small)) / 2)}
.card-glance-when [data-prompt-actor]>.wire-icon {color:var(--prompt-author-ink)}
.card-glance-prompt {display:grid;align-content:start;gap:var(--space-xs);min-width:0;padding-block-start:var(--space-sm)}
#activityList .card-glance :is(.card-excerpt,.recognition-row>.request-card-prompt) {-webkit-line-clamp:2;line-clamp:2}
.card-glance-outcome {display:grid;grid-template-columns:minmax(0,1fr);align-content:start;min-width:0}
/* The outcome and Ask share one round face: the pill radius, the 32px control face, one inset, one 16px glyph and one gap. */
.card-glance .card-outcome {display:grid;justify-self:stretch;min-height:44px;align-content:center}
.card-glance .card-outcome-face {box-sizing:border-box;min-height:32px;padding:0 calc(var(--pill-inset) - 1px);gap:var(--pill-gap);border-radius:var(--radius-pill)}
.card-glance .card-outcome>[data-icon-role=forward] {display:none}
.card-glance .ask-agent-action {justify-content:flex-start;width:100%;border-radius:var(--radius-pill)}
.card-glance :is(.card-outcome-face,.ask-agent-action)>.wire-icon {width:16px;height:16px}
.card-glance-tail {display:grid;justify-items:end;padding-block-start:var(--space-xs)}
.card-glance .ask-agent-status {text-align:start}
/* Beside the reader or in the Copilot panel: who and when become one line above the prompt; the outcome pair keeps its column. */
@container (max-width:52rem) {
 .card-glance-row {grid-template-columns:minmax(0,1fr) 13rem 44px;row-gap:var(--space-xs);padding-inline-start:var(--space-lg)}
 .card-glance-when {grid-area:1/1;display:flex;flex-wrap:wrap;column-gap:var(--space-md)}
 .card-glance-prompt {grid-area:2/1;padding-block-start:0}
 .card-glance-outcome {grid-area:1/2/3/3}
 .card-glance-tail {grid-area:1/3/3/4}
}
@container (max-width:32rem) {
 .card-glance-row {grid-template-columns:minmax(0,1fr) 44px}
 /* Enlarged text on a narrow row: who and when wrap instead of running under Hide. */
 .card-glance-when>* {white-space:normal;min-width:0;overflow-wrap:anywhere}
 /* A narrow row with enlarged text holds few words per line; a third line keeps short prompts whole. */
 #activityList .card-glance :is(.card-excerpt,.recognition-row>.request-card-prompt) {-webkit-line-clamp:3;line-clamp:3}
 .card-glance-outcome {grid-area:3/1/4/3;grid-template-columns:repeat(auto-fit,minmax(min(100%,13rem),max-content));column-gap:var(--space-sm)}
 .card-glance-tail {grid-area:1/2}
}
.card-request-context .request-card-open.recognition-row {display:grid;grid-template-columns:minmax(0,1fr) auto;gap:10px;align-items:start;width:100%;min-block-size:44px;padding:0;border:0;background:transparent;text-decoration:none;color:var(--ink);font:var(--weight-regular) var(--type-reading)/var(--leading-reading) var(--font);white-space:pre-wrap}
.recognition-row>:is(.card-excerpt,.request-card-prompt) {min-width:0}
.recognition-row>[data-icon-role=read] {width:1.5em;height:1.5em;padding:.2em;border-radius:4px;color:var(--muted)}
.recognition-row:is(:hover,:focus-visible)>[data-icon-role=read] {background:var(--hover);color:var(--accent)}
.recognition-row:active>[data-icon-role=read] {background:var(--accent-soft);color:var(--ink)}
@media(forced-colors:active) {.recognition-row:is(:hover,:active)>[data-icon-role=read] {outline:1px solid LinkText}}
#activityList :is(.card-excerpt,.recognition-row>.request-card-prompt) {
 display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:3;overflow:hidden;
 white-space:normal;overflow-wrap:anywhere;line-height:var(--leading-reading);
}
@container(max-width:36rem) {#activityList :is(.card-excerpt,.recognition-row>.request-card-prompt) {-webkit-line-clamp:4}}
.card-quotation {margin:0;color:var(--muted)}.card-quotation summary,.card-more-targets summary {min-height:44px;align-content:center;width:fit-content;cursor:pointer;font-size:var(--type-small)}
.card-identities {min-width:0;margin:0;padding-inline-start:16px;border-inline-start:1px solid var(--control);font:var(--type-small)/1.5 var(--font)}
.card-identities:empty {display:none}.card-identity-field {display:grid;grid-template-columns:5em minmax(0,1fr);gap:8px;align-items:baseline}
.card-identity-field+.card-identity-field {margin-top:4px}.card-identity-field dt {margin:0;color:var(--muted)}
.card-identity-values {display:flex;align-items:baseline;flex-wrap:wrap;gap:.22em 1em;margin:0;min-width:0;overflow-wrap:anywhere}
.card-identity-values>* {min-width:0;max-width:100%}
.card-tool-list {display:flex;flex-wrap:wrap;align-items:baseline;gap:.15em 1em;margin:0;padding:0;list-style:none;max-width:100%}
.card-tool-item {max-width:100%;min-width:0;color:var(--ink);overflow-wrap:anywhere}
.card-tool-item .card-tool-name {min-width:0;overflow-wrap:anywhere}
.card-tool-item .card-tool-count {white-space:nowrap;font:inherit;color:var(--muted);font-variant-numeric:tabular-nums}
.card-identities .service-cue {--cue-icon-size:16px;align-items:baseline}
.card-identities .service-cue>.wire-icon {align-self:flex-start;margin-block-start:.15em}
:is(.card-reading-details,.tool-call-heading) {--call-key-width:4.5rem;--call-key-gap:var(--space-sm)}
/* The final token link includes the gutter before the card actions in its hit area. */
:is(.card-reading-details,.reader-call-services) .card-identity-field {grid-template-columns:var(--call-key-width) minmax(0,1fr);gap:var(--call-key-gap)}
:is(.card-reading-details,.reader-call-services) .card-targets .card-identity-values {flex-flow:column nowrap;align-items:flex-start;gap:2px}
:is(.card-reading-details,.reader-call-services) :is(dt,dd,.semantic-cue,.card-gap-link) {font:inherit}
:is(.card-reading-details,.reader-call-services) .service-cue {--cue-icon-size:1rem;gap:6px}
:is(.card-reading-details,.reader-call-services) .service-cue>span {color:var(--ink)}
:is(.card-reading-details,.reader-call-services) .service-cue>.wire-icon {margin-block-start:calc((1lh - var(--cue-icon-size)) / 2)}
.card-reading-actions {display:flex;align-items:center;flex-wrap:wrap;gap:0 12px;padding:2px var(--card-reading-inset) 5px;color:var(--muted);font:var(--type-small)/1.5 var(--font)}
.card-evidence-link {display:inline-flex;align-items:center;gap:.3em;min-height:44px;max-width:100%;overflow-wrap:anywhere;color:var(--ink)}
.request-row .card-evidence-link:any-link {background:transparent;text-decoration:none}
button.card-evidence-link {margin:0;padding:0;border:0;background:transparent;font:inherit;text-align:start;cursor:pointer}
.card-outcome-action,.card-gap-action {padding-inline-start:var(--space-xs);color:var(--ink);font-weight:var(--weight-regular);overflow-wrap:anywhere}
.card-gap-action {color:var(--muted)}
:is(.card-evidence-link,.usage-chip-line)>[data-icon-role=forward] {flex:none;width:1.55em;height:1.55em;padding:.22em;border-radius:4px}
.card-evidence-link:is(:hover,:focus-visible)>[data-icon-role=forward],.card-evidence-link:is(:hover,:focus-visible) .usage-chip-line>[data-icon-role=forward] {background:color-mix(in srgb,currentColor 12%,transparent)}
.card-evidence-link:active>[data-icon-role=forward],.card-evidence-link:active .usage-chip-line>[data-icon-role=forward] {background:color-mix(in srgb,currentColor 24%,transparent)}
@media(forced-colors:active) {.card-evidence-link:is(:hover,:active)>[data-icon-role=forward],.card-evidence-link:is(:hover,:active) .usage-chip-line>[data-icon-role=forward] {outline:1px solid LinkText}}
/* Input and output read as one fact: label-then-value pairs with the card's list spacing, no glyph divider.
   Real spaces keep the text readable when copied or announced. */
.token-pair {display:inline;min-width:0}
.token-pair-unit {display:inline-block;white-space:nowrap}
.token-pair-unit:not(:last-child) {margin-inline-end:.75em}
.token-pair-joined>.token-pair-unit:not(:last-child) {margin-inline-end:0}
.token-pair-label {color:var(--muted)}
.token-pair-value {color:var(--ink);font-variant-numeric:tabular-nums}
.usage-table .usage-answer th {padding-inline-start:var(--space-2xl)}
.card-reading-actions .request-card-open-label {margin-inline-start:auto}
.card-reading-actions .card-panel-link {min-height:44px;gap:8px;padding-inline:6px;border-radius:4px;color:var(--ink);text-decoration:none}
.card-reading-actions .card-panel-link:is(:hover,:active) {background:none;text-decoration:none}
.card-panel-link>.wire-icon {flex:none;width:1.75rem;height:1.75rem;padding:5px;border-radius:4px;background:var(--canvas);box-shadow:inset 0 0 0 1px var(--surface-edge)}
.card-panel-link:is(:hover,:focus-visible)>.wire-icon {background:var(--hover);box-shadow:inset 0 0 0 1px var(--control)}
.card-panel-link:is(:active,[aria-expanded=true])>.wire-icon {background:var(--accent-soft)}
.card-panel-link[aria-expanded=false]>.wire-icon:nth-of-type(2),.card-panel-link[aria-expanded=true]>.wire-icon:first-of-type {display:none}
.card-feedback {display:grid;min-width:0}
.card-feedback .card-orientation {gap:0 10px}
.card-problem-area {display:grid;align-content:start;gap:4px;margin-block:2px 4px;padding-inline-start:12px;border-inline-start:1px solid var(--screen-returned-issue);min-width:0}
.card-feedback:has(.card-failure) .card-problem-area {border-color:var(--tool-negative)}
.card-problem-title {margin:0;color:var(--ink);font:var(--weight-strong) var(--type-body)/1.5 var(--font)}
.card-problem-area {container-type:inline-size}
.card-problem-area[data-problem-tone=unknown] {border-color:var(--unknown)}
/* One row per reason, led by its tool, like the card's Source/Recorded/Tools facts. */
.card-problem-rows {display:grid;grid-template-columns:minmax(7.5rem,max-content) minmax(0,1fr);gap:12px 20px;margin:2px 0 0;min-width:0}
.card-problem-tool,.card-problem-more {grid-column:1;margin:0;overflow-wrap:anywhere}
.card-problem-tool {color:var(--ink);font-weight:var(--weight-strong)}
.card-problem-more {color:var(--muted)}
.card-problem-cause {grid-column:2;display:grid;justify-items:start;gap:2px;max-width:65ch;margin:0;min-width:0;overflow-wrap:anywhere}
.card-problem-what {display:flex;flex-wrap:wrap;align-items:center;gap:0 14px;margin:0;min-width:0}
.card-problem-kind {color:var(--tool-negative);font-weight:var(--weight-medium)}
.card-problem-cause[data-problem-tone=returned] .card-problem-kind {color:var(--screen-returned-issue)}
.card-problem-cause[data-problem-tone=unknown] .card-problem-kind {color:var(--unknown)}
.card-problem-codes {display:inline-flex;flex-wrap:wrap;gap:0 8px;min-width:0}
.card-problem-codes>code {padding:0;border:0;background:none;color:var(--ink);font:var(--weight-regular) var(--type-caption)/1.5 var(--mono);overflow-wrap:anywhere}
.card-problem-calls {color:var(--muted)}
.card-problem-why {margin:0;color:var(--ink)}
/* The recorded words are capped at two lines; the reader keeps the full diagnostic. Codes sit above, never clipped. */
.card-problem-quote {display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;line-clamp:2;overflow:hidden}
.card-entry-links {display:flex;flex-wrap:wrap;gap:0 14px}
.card-problem-action {margin-top:4px}
@container (max-width:26rem) {
 .card-problem-rows {grid-template-columns:minmax(0,1fr);row-gap:2px}
 .card-problem-cause {grid-column:1;margin-bottom:10px}
}
.card-issue-owner {color:var(--muted);font:var(--weight-regular) var(--type-small)/1.45 var(--font);min-width:0;overflow-wrap:anywhere}
.card-problem-line {display:grid;justify-items:start;max-width:100%;min-width:0}
.card-problem-line>.card-evidence-link {align-items:flex-start;line-height:1.5}
.card-issue-detail {max-width:65ch;color:var(--ink);font:var(--weight-regular) var(--type-body)/1.5 var(--font);overflow-wrap:anywhere}
.card-problem-next {margin:0;max-width:65ch;color:var(--ink);font:var(--weight-regular) var(--type-body)/1.5 var(--font);overflow-wrap:anywhere}
.reader-issue-note {--issue-ink:var(--tool-negative);margin:0 0 5px 9px;padding:4px 0 5px 13px;border-inline-start:1px solid var(--issue-ink);max-width:65ch;color:var(--ink);overflow-wrap:anywhere}
.reader-issue-note {display:block;list-style:none}
.call-reason-list:has(>.reader-issue-note) {padding-inline-start:0}
.call-reason-list:has(>.reader-issue-note)>.call-reason-item:not(.reader-issue-note) {margin-inline-start:1.5em}
.reader-issue-note[data-issue-channel=entry] {--issue-ink:var(--screen-returned-issue)}
@media(forced-colors:active){.card-problem-area,.reader-issue-note {border-color:CanvasText}}
/* Inside GitHub Copilot: one outline control in the palette accent asks the WIRE agent about every problem. */
.card-problem-head {display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:0 12px;justify-self:stretch;min-width:0}
.card-problem-head>:is(h3,h4) {flex:1 1 auto;margin:0}
/* The status takes its own row under the control, so the control never moves when it appears. */
.ask-agent {display:contents}
.ask-agent-action {--pill-ink:var(--accent);--pill-border:var(--accent);--pill-hover-border:var(--accent);
 --pill-fill:color-mix(in srgb,var(--accent) 8%,var(--paper));--pill-hover:color-mix(in srgb,var(--accent) 16%,var(--paper));
 --pill-pressed:color-mix(in srgb,var(--accent) 24%,var(--paper));display:inline-flex;align-items:center;gap:8px;font-weight:var(--weight-medium)}
.ask-agent-action[aria-disabled=true] {cursor:default}
.ask-agent-action>.wire-icon {flex:none}
.ask-agent-status {flex-basis:100%;order:1;color:var(--muted);font:var(--weight-regular) var(--type-small)/1.45 var(--font);text-align:end}
.ask-agent-status:empty {display:none}
.reader-section>.ask-agent-status {display:block;margin:0 0 8px}
@media(forced-colors:active){.ask-agent-action {--pill-ink:ButtonText;--pill-border:ButtonText}}
/* Problem messages share the card Problem area's edge, inset and reading type. */
.problem-message {--problem-ink:var(--surface-edge);display:grid;justify-items:start;align-content:start;gap:var(--space-xs);max-width:100%;min-width:0;margin-block:var(--space-sm);padding-inline-start:var(--space-md);border-inline-start:1px solid var(--problem-ink);color:var(--ink);font:var(--weight-regular) var(--type-body)/1.5 var(--font)}
.problem-message[data-problem-tone=failure] {--problem-ink:var(--tool-negative)}
.problem-message[data-problem-tone=returned] {--problem-ink:var(--screen-returned-issue)}
.problem-message[data-problem-tone=warning] {--problem-ink:var(--warning)}
.problem-message[data-problem-tone=unknown] {--problem-ink:var(--unknown)}
.problem-message>p,.problem-message>:is(h2,h3,h4) {max-width:65ch;margin:0;overflow-wrap:anywhere}
.problem-message>.problem-message-what {color:var(--ink);font:var(--weight-strong) var(--type-body)/1.5 var(--font)}
.problem-message>.problem-message-action {margin-block-start:var(--space-xs)}
@media(forced-colors:active){.problem-message {border-color:CanvasText}}
/* Inside the Analyze list surface, align with the card body inset. */
.wire-frontend-react #activityList .problem-message {margin:var(--space-lg) var(--card-reading-inset)}
.request-row .returned-issue-ink,.reader-returned-cue {color:var(--screen-returned-issue)}
.reader-call-secondary .card-identities {padding:0;border:0}
.reader-section-jumps {column-gap:var(--space-sm);margin-bottom:0}
.reader-returned-facts>summary {min-height:44px}
.reader-returned-facts>summary {width:fit-content;align-content:center;cursor:pointer}
.reader-app-context {margin:4px 0 0}.reader-app-context>summary {min-height:44px;width:fit-content;align-content:center;cursor:pointer;font-size:var(--type-small)}
.reader-app-context-text {margin:0;padding:8px 12px;border-left:2px solid var(--line);color:var(--muted);font-size:var(--type-small);white-space:pre-wrap;overflow-wrap:anywhere}
:is(.reader-returned-facts,.card-more-targets,.card-quotation,.reader-app-context)>summary {color:var(--accent)}
:is(.reader-returned-facts,.card-more-targets,.card-quotation,.reader-app-context)>summary:hover::marker {color:var(--ink)}
:is(.reader-returned-facts,.card-more-targets,.card-quotation,.reader-app-context)>summary:active {color:var(--ink)}
.reader-returned-cue {font-size:var(--type-small);overflow-wrap:anywhere}
.returned-call-parent {display:none;color:var(--muted);font-size:var(--type-small)}
.api-result-entry:focus-within .returned-call-parent,.api-result-entry[aria-current=true] .returned-call-parent {display:block}
@container(max-width:57rem) {.card-reading-body {grid-template-columns:minmax(0,1fr);gap:8px}.card-reading-body>.card-identities {padding:6px 0 0;border-inline-start:0;border-top:1px solid var(--rule)}}
@container(max-width:57rem) {
 .card-reading-body:has(>.card-reading-details) {grid-template-columns:minmax(0,1fr);gap:12px}
 .card-reading-details {border-block-start:1px solid var(--surface-divider);padding-block-start:12px}
}
@container(max-width:26rem) {.card-reading-body,.card-reading-actions {padding-inline:12px}.card-identity-field {grid-template-columns:minmax(0,1fr);gap:0}}
@container(max-width:18rem) {.card-reading-details .card-identity-field {grid-template-columns:minmax(0,1fr);gap:2px}}
@container(max-width:32rem) {.request-card-open {--request-card-inset:16px}}
.interaction-summary {display:flex;flex-wrap:wrap;align-items:center;gap:var(--space-sm) var(--space-lg);margin-top:var(--space-sm);font-size:var(--type-small);line-height:var(--leading-ui);color:var(--muted)}
.interaction-identity {display:grid;gap:var(--space-xs);flex-basis:100%;min-width:0;color:var(--ink)}
.identity-group,.identity-list {min-width:0;max-width:100%;overflow-wrap:anywhere}
.identity-key,.identity-gap {color:var(--muted)}
.identity-overflow {font:inherit;color:inherit}
.identity-list .service-cue {display:inline-block;position:relative;vertical-align:baseline;padding-inline-start:calc(var(--cue-icon-size,20px) + var(--space-sm))}
.identity-list .service-cue .wire-icon {position:absolute;inset-inline-start:0;inset-block-start:calc((1lh - var(--cue-icon-size,20px)) / 2);margin:0}
.interaction-summary .recorded-results {align-items:center;margin:0;font:inherit;gap:4px 8px}
:is(.interaction-summary,.matched-action,.call-heading) .service-cue {--cue-icon-size:20px;font-weight:var(--weight-regular);line-height:inherit}
:is(.interaction-summary,.request-card-summary,.matched-action,.call-heading) .recorded-result {font-size:var(--type-small)}
:is(.interaction-summary,.request-card-summary,.matched-action,#requestContent) .recorded-result-label {font-weight:var(--weight-regular);text-transform:none;letter-spacing:0}
.interaction-summary .result-unavailable,.interaction-summary .muted {font:inherit}
#activityList>.request-row .interaction-body {display:grid;gap:12px;min-width:0}
#activityList>.matched-action {gap:12px}
#activityList>.activity-card .full-text-preview,#activityList>.activity-card .full-text-body pre {font-family:var(--font);line-height:var(--leading-reading);padding-inline:2px;overflow:visible;max-height:none}
#activityList>.activity-card .full-text-preview {font-weight:var(--weight-regular);font-style:normal}
#activityList>.activity-card .full-text-body .ux-code-block {max-inline-size:76ch;font-size:var(--type-reading)}
#activityList>.activity-card .full-text-body pre {font-weight:var(--weight-regular);font-style:normal;padding-inline:var(--space-lg)}
#activityList>.activity-card .full-text-preview-label {--metadata-target:max(44px,1.5rem);line-height:var(--leading-ui)}
#activityList>.activity-card .request-meta .metadata-item {--metadata-target:max(44px,1.5rem);line-height:var(--leading-ui)}
#activityList>.activity-card .full-text-preview {margin-block:4px 0}
#activityList>.activity-card .full-text-passage {max-width:68ch;min-width:0;margin-top:4px;font-size:var(--type-body);line-height:var(--leading-reading);overflow-wrap:anywhere}
#activityList>.activity-card .full-text-passage>.full-text-preview {display:inline;margin:0;color:var(--ink);font-size:inherit;max-width:68ch}
#activityList>.activity-card .full-text-passage>.full-text-preview[hidden] {display:none}
#activityList>.activity-card .full-text-passage>.full-text-toggle {display:inline-flex;vertical-align:middle;min-height:44px;min-width:44px;margin:0;padding:10px;border:0;border-radius:2px;background:transparent;color:var(--ink);font:inherit;font-style:normal;font-weight:var(--weight-regular)}
#activityList>.activity-card .full-text-passage>.full-text-toggle::before {content:none}
#activityList>.activity-card .full-text-passage>.full-text-toggle:hover {background:var(--hover)}
#activityList>.activity-card .full-text-passage>.full-text-toggle:active {background:var(--pill-pressed)}
#activityList>.activity-card .full-text-availability {margin:4px 0 0}
#activityList>.activity-card .card-details {display:grid;gap:12px 32px;min-width:0}
#activityList>.activity-card .card-activity {display:grid;align-content:start;gap:8px;min-width:0}
#activityList>.matched-action .card-activity {gap:var(--space-sm)}
#activityList>.activity-card .activity-card-facts {display:grid;align-content:start;gap:4px;margin:0;min-width:0;font-size:var(--type-small);line-height:var(--leading-ui)}
#requestContent .interaction-model-fact {display:grid;gap:6px;margin:4px 0 0;min-width:0;font-size:var(--type-small);line-height:var(--leading-ui)}
#activityList>.activity-card .activity-card-facts>div,#requestContent .interaction-model-fact>div {display:flex;flex-wrap:wrap;align-items:baseline;gap:2px 8px;min-width:0}
#activityList>.activity-card .activity-card-facts dt {font:inherit;color:var(--muted);overflow-wrap:anywhere;max-width:100%}
#requestContent .interaction-model-fact dt {font:inherit;overflow-wrap:anywhere;max-width:100%}
#activityList>.activity-card .activity-card-facts dd,#requestContent .interaction-model-fact dd {font:inherit;margin:0;min-width:0;max-width:100%;overflow-wrap:anywhere}
#activityList>.activity-card .activity-card-facts dd {color:var(--ink)}
#activityList>.activity-card .activity-card-facts .model-recording-note {flex-basis:100%;color:var(--muted)}
#activityList>.activity-card .activity-card-facts :is(.request-meta,.card-chat>.text-link,.source-reference,.service-context-label) {color:var(--ink)}
#activityList>.activity-card .activity-card-facts dd .semantic-cue {font-weight:var(--weight-regular)}
#activityList>.activity-card :is(.project-context,.request-meta,.recorded-results,.call-duration) {font-size:inherit;line-height:inherit;margin:0}
#activityList>.activity-card .card-chat {display:flex;flex-wrap:wrap;align-items:baseline;gap:0 8px;min-width:0}
#activityList>.activity-card .card-chat>.text-link {display:inline-flex;align-items:baseline;min-height:24px;min-width:24px;max-width:100%;overflow-wrap:anywhere;font-weight:var(--weight-regular)}
#activityList>.activity-card .interaction-tools {display:grid;gap:4px;margin:0;padding:0;list-style:none;color:var(--ink);font:inherit}
#activityList>.activity-card .interaction-tools>li {display:flex;flex-wrap:wrap;align-items:baseline;gap:0 6px;min-width:0}
#activityList>.activity-card .card-tool-name {font:inherit;overflow-wrap:anywhere;min-width:0}
#activityList>.activity-card .recorded-results {align-items:center;gap:4px 12px}
#activityList>.activity-card .result-unit {font-weight:var(--weight-regular)}
#activityList>.activity-card .recorded-result-label {text-transform:none;letter-spacing:0;font-weight:var(--weight-regular)}
#activityList>.activity-card .card-outcomes {font-size:var(--type-small)}
#activityList>.activity-card .card-result-scope {flex-basis:100%;color:var(--muted)}
#activityList>.activity-card .card-result-note {margin:0;font-size:var(--type-small);line-height:var(--leading-ui);overflow-wrap:anywhere}
#activityList>.activity-card .context-help-note {margin:4px 0 0;line-height:var(--leading-ui)}
@container(min-width:50rem) {
 #activityList>.activity-card .card-details {grid-template-columns:minmax(0,1fr) minmax(0,1fr)}
}
#activityList>.activity-card .interaction-details {grid-template-columns:minmax(0,1fr);gap:8px}
#activityList>.activity-card .interaction-details .activity-card-facts {display:flex;flex-wrap:wrap;align-items:center;gap:4px 24px}
#activityList>.activity-card .interaction-details .card-operation>dt {position:absolute;inline-size:1px;block-size:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
#activityList>.activity-card .interaction-details .card-operation>dd {display:flex;flex-wrap:wrap;align-items:center;gap:4px 16px}
#activityList>.activity-card .interaction-details .card-tools {flex-basis:100%}
#activityList>.activity-card .interaction-details .interaction-tools {display:flex;flex-wrap:wrap;gap:4px 16px}
#activityList>.activity-card .interaction-details .card-context {column-gap:20px}
@media(min-width:700px) {
 #activityList>.activity-card .full-text {display:grid;grid-template-columns:minmax(0,1fr) auto;column-gap:16px}
 #activityList>.activity-card .full-text>:not(.full-text-actions,.full-text-body) {grid-column:1}
 #activityList>.activity-card .full-text>.full-text-actions {grid-column:2;grid-row:1/span 2;align-self:start;justify-content:flex-end;margin:0}
 #activityList>.activity-card .full-text>.full-text-body {grid-column:1/-1}
}
.interaction-select {display:grid;place-items:center;min-width:44px;min-height:44px;cursor:pointer;border-radius:var(--radius-small)}
.interaction-select:focus-within {outline:2px solid var(--focus);outline-offset:2px}
.interaction-select input {margin:0}
@media(max-width:699px) {
 #activityView>.section-heading {align-items:stretch}
 #activityView>.section-heading>.filter-field {margin-inline-start:0;width:100%}
 #activityView>.section-heading>.filter-field input {width:100%}
}
${analyzeLayoutStyles}
#outcomeChart .percentage-content[data-unit-mode=separate] {display:block}
.app-header,.app-sidebar,.navigation-drawer {background:var(--navigation-paper)}
#contextSidebar {--paper:var(--context-paper);--pill-fill:var(--paper)}
.select-popup,.wire-search-panel,dialog:not(#contextSidebar,.navigation-drawer) {
 --paper:var(--floating-paper);--pill-fill:var(--paper);
}
@media(forced-colors:none) {
 :root[data-evidence-theme=dark] button:disabled {color:var(--muted);--pill-ink:var(--muted);--pill-fill:transparent;--action-shadow:none}
}
@media(prefers-color-scheme:dark) and (forced-colors:none) {
 :root:not([data-evidence-theme]) button:disabled {color:var(--muted);--pill-ink:var(--muted);--pill-fill:transparent;--action-shadow:none}
}
.settings-content,.collector-panel,.collection-status-view>.settings-section,
#activityList>.activity-card,#reportsView :is(.report-journey,#bundles) {
 box-shadow:var(--panel-shadow);
}
.select-popup,.wire-search-panel {border-color:var(--surface-edge)}
dialog:not(#contextSidebar,.navigation-drawer) {box-shadow:var(--surface-shadow)}
@media(forced-colors:active) {
 .settings-content,.collector-panel,.collection-status-view>.settings-section,
 #activityList>.activity-card,#reportsView :is(.report-journey,#bundles) {outline:1px solid CanvasText;box-shadow:none}
}
/* Screen-only semantic aliases follow shared chart CSS; saved output keeps its own palette. */
${screenServiceInkStyles}
:root[data-evidence-theme],:root:not([data-evidence-theme]) {
 --chart-teal-top:var(--screen-success-high);--chart-teal-mid:var(--chart-success);
 --chart-teal-base:var(--screen-success-low);--chart-teal-side:var(--chart-success);
 --chart-teal-cap:var(--chart-success);--chart-teal-label:var(--chart-success);
 --chart-pink-top:var(--screen-failure-high);--chart-pink-mid:var(--chart-failure);
 --chart-pink-base:var(--screen-failure-low);--chart-pink-side:var(--chart-failure);
 --chart-pink-cap:var(--chart-failure);--chart-pink-label:var(--chart-failure);
 --chart-cyan-top:var(--screen-failure-high);--chart-cyan-mid:var(--chart-failure);
 --chart-cyan-base:var(--screen-failure-low);--chart-cyan-side:var(--chart-failure);
 --chart-cyan-cap:var(--chart-failure);--chart-cyan-label:var(--chart-failure);
 --chart-orange-top:var(--chart-partial);--chart-orange-mid:var(--chart-partial);
 --chart-orange-base:var(--chart-partial);--chart-orange-side:var(--chart-partial);
 --chart-orange-cap:var(--chart-partial);--chart-orange-label:var(--chart-partial);
 --chart-slate-top:var(--chart-unknown);--chart-slate-mid:var(--chart-unknown);
 --chart-slate-base:var(--chart-unknown);--chart-slate-side:var(--chart-unknown);
 --chart-slate-cap:var(--chart-unknown);--chart-slate-label:var(--chart-unknown);
 --chart-service-files-label:var(--screen-service-files);--chart-service-files-mid:var(--screen-service-files);
 --prompt-author-user:var(--screen-prompt-user);
}
.settings-search-results mark,body .comparison-reading summary {font-weight:var(--weight-medium)}
.percentage-card[data-breakdown=outcomes] .percentage-legend-row .percentage-label {color:var(--column-label)}
.select-option:has(:is(.result-tone-failure,.result-tone-transport)) .result-option-label,
.select-trigger:has(:is(.result-tone-failure,.result-tone-transport)) .result-option-label {color:var(--chart-failure)}
.result-option-value[data-result-layer=tool]:has(.result-tone-failure) .result-option-label {color:var(--tool-negative)}
.result-option-value[data-result-layer=reported-api]:has(.result-tone-failure) .result-option-label {color:var(--screen-returned-issue)}
@media(forced-colors:active) {
 button::before,.button-link::before {border-color:ButtonText}
 button:disabled::before {border-color:GrayText}
 #bundleList .saved-report-summary {border-inline-start-width:0;padding-inline-start:3px}
 .request-card-open {border-inline-start-width:0;padding-inline-start:calc(var(--request-card-inset) + 3px)}
 #bundleList .saved-library-row[data-detail-active] .saved-report-summary {border-inline-start:3px solid Highlight;padding-inline-start:0}
 .request-row[data-detail-active]>.request-card-open {border-inline-start:3px solid Highlight;padding-inline-start:var(--request-card-inset)}
 :is(.report-step[aria-current=step],[role=tab][aria-selected=true]) {border-bottom:2px solid Highlight}
 :is(.primary-navigation,.settings-categories) a[aria-current=page] {background:Highlight;color:HighlightText;forced-color-adjust:none}
 .primary-navigation a>.wire-icon {color:LinkText}
 .primary-navigation a[aria-current=page]>.wire-icon {color:HighlightText}
 .percentage-card[data-breakdown=outcomes] .percentage-legend-row .percentage-label,
 .select-option:has(:is(.result-tone-failure,.result-tone-transport)) .result-option-label,
 .select-trigger:has(:is(.result-tone-failure,.result-tone-transport)) .result-option-label {color:CanvasText}
}
`;
