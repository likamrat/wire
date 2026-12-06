export const settingsStyles = `
#usageCountDialog #usageCountBoundary{color:var(--muted);margin:0 0 16px}
#usageCountPreviewResult{margin:0;padding:4px 0 4px 16px;border-left:3px solid var(--accent)}
#usageCountPreviewResult h3{margin:0;font-size:var(--type-reading);line-height:var(--leading-reading)}
#usageCountPreviewResult p{margin:8px 0}
#usageCountReasons{margin:0;padding-left:20px}
#usageCountReasons li+li{margin-top:4px}
.release-reader>header,.release-meta{display:flex;align-items:center;gap:8px 12px;flex-wrap:wrap}
.release-reader>header{margin:16px 0 8px}
.release-meta{justify-content:space-between;color:var(--muted);font-size:var(--type-small);border-bottom:1px solid var(--surface-divider);padding-bottom:var(--space-md);margin-bottom:var(--space-sm)}
.release-meta>div{display:flex;align-items:baseline;gap:4px var(--space-md);flex-wrap:wrap}
.release-meta strong{color:var(--ink)}
.release-meta button{display:inline-grid;place-items:center;text-align:center}
#releaseNotesBody{max-width:68ch;margin:20px 0;overflow-wrap:anywhere}
#releaseNotesBody:empty{display:none}
#releaseNotesBody h3{margin:20px 0 6px}
#releaseNotesBody :is(ul,ol){padding-inline-start:1.4em}
#releaseNotesBody strong{font-weight:var(--weight-strong)}
#releaseNotesBody code{font-family:var(--mono);font-size:.9em}
#releaseNotesBody a{color:var(--accent);text-decoration:underline;text-decoration-thickness:1px;text-underline-offset:3px}
#releaseNotesBody a:is(:hover,:active){color:var(--ink)}
#releaseNotesBody a:focus-visible{outline:2px solid var(--focus);outline-offset:2px}
:is(.release-reader,.app-version-card,#appUpdateNotice) .navigation-action{display:inline-flex;align-items:center;gap:var(--pill-gap);min-height:44px;max-width:100%;color:var(--ink);font:var(--weight-medium) var(--type-control)/var(--leading-control) var(--font);overflow-wrap:anywhere}
:is(.release-reader,.app-version-card,#appUpdateNotice) .navigation-action .wire-icon{flex:none;width:var(--icon-size-small);height:var(--icon-size-small)}
@media(forced-colors:active){:is(.release-reader,.app-version-card,#appUpdateNotice) .navigation-action:focus-visible::before{outline-color:Highlight}}
#appUpdateNotice {position:relative;box-sizing:border-box;max-width:100%;padding:var(--space-lg);margin-bottom:var(--space-lg);
 border:1px solid var(--rule);border-radius:var(--radius);background:var(--paper);box-shadow:var(--toast-shadow);
 transition:transform 300ms cubic-bezier(.2,0,0,1),opacity 200ms ease-out,visibility 300ms}
#appUpdateNotice>.wire-icon,#appUpdateDismiss>.wire-icon {display:none}
#appUpdateNotice[data-updated] {display:grid;grid-template-columns:auto minmax(0,1fr) auto;align-items:center;column-gap:var(--space-xs);padding:var(--space-xs);padding-inline-start:var(--space-md);
 color:var(--ink)}
#appUpdateNotice[data-updated]>.wire-icon,#appUpdateNotice[data-updated] #appUpdateDismiss>.wire-icon {display:block;flex:none}
#appUpdateNotice[data-updated]>.wire-icon {grid-area:1/1}
#appUpdateNotice[data-updated] .app-update-copy {grid-area:1/2}
#appUpdateNotice[data-updated] .app-update-notes {grid-area:2/2/3/4}
#appUpdateNotice[data-updated] #noticeReleaseNotes {grid-area:3/2;justify-self:start}
#appUpdateNotice[data-updated] .app-update-actions {grid-area:1/3}
#appUpdateNotice:not([data-updated]) .app-update-notes,.app-update-notes[hidden] {display:none}
#appUpdateNotice[data-updated]>.wire-icon {width:var(--icon-size-small);height:var(--icon-size-small);color:var(--success)}
#appUpdateNotice[data-updated] .app-update-copy {flex:1;min-width:0;overflow-wrap:anywhere}
#appUpdateNotice[data-updated] strong {font-weight:var(--weight-medium)}
#appUpdateNotice[data-updated] .app-update-actions {flex:none;margin:0}
#appUpdateNotice[data-updated] #appUpdateDismiss {display:grid;place-items:center;width:44px;min-height:44px;padding:0;color:inherit;
 --pill-hover:color-mix(in srgb,currentColor 10%,transparent);--pill-pressed:color-mix(in srgb,currentColor 16%,transparent)}
#appUpdateNotice[data-updated] #appUpdateDismiss>span {display:none}
#appUpdateNotice[data-updated] #appUpdateDismiss:focus-visible {outline:2px solid currentColor;outline-offset:-2px}
#appUpdateNotice[inert] {visibility:hidden;pointer-events:none;opacity:0;transform:translateY(1.25rem);transition-duration:180ms}
/* "WIRE updated" leaving on its own fades in place instead of sliding away. */
#appUpdateNotice[data-fading][inert] {transform:none;transition:opacity 400ms ease-out,visibility 0s linear 400ms}
body:has(#appUpdateFence[open]) #appUpdateNotice,body:has(#workspace:not([hidden]) #settingsView:not([hidden]) [data-settings-section=general]:not([hidden])) #appUpdateNotice[data-install-result] {display:none;transition:none}
@media(min-width:64rem) {
 #appUpdateNotice:not([data-updated]) {position:fixed;z-index:var(--layer-header);inset-inline-start:10px;inset-block-end:7.5rem;width:clamp(14rem,calc(var(--app-sidebar-width,216px) - 20px),19rem);padding:var(--space-md);margin:0}
 :root[data-navigation=collapsed] #appUpdateNotice:not([data-updated]) {inset-inline-start:calc(var(--app-sidebar-width,64px) + 8px);width:16rem}
}
@media(width < 64rem) {
 #appUpdateNotice {transition-property:transform,opacity,visibility,display;transition-behavior:allow-discrete}
 #appUpdateNotice[inert] {display:none}
 @starting-style {#appUpdateNotice:not([inert]) {opacity:0;transform:translateY(1.25rem)}}
 /* In the page flow, the space closes smoothly after the fade so content doesn't jump. */
 #appUpdateNotice[data-fading] {interpolate-size:allow-keywords}
 #appUpdateNotice[data-fading][inert] {overflow:hidden;height:0;padding-block:0;margin-block:0;border-block-width:0;
  transition:opacity 400ms ease-out,height 300ms cubic-bezier(.2,0,0,1) 400ms,padding-block 300ms cubic-bezier(.2,0,0,1) 400ms,
   margin-block 300ms cubic-bezier(.2,0,0,1) 400ms,border-block-width 300ms 400ms,visibility 0s linear 700ms,display 0s linear 700ms allow-discrete}
}
@media(prefers-reduced-motion:reduce) {
 #appUpdateNotice,#appUpdateNotice[inert] {transition:none;transform:none}
}
/* "WIRE updated" floats at the top right of the content at every width, with the installed
   notes scrolling inside a bounded area so they never squeeze the heading. */
#appUpdateNotice[data-updated] {position:fixed;z-index:var(--layer-header);margin:0;grid-template-rows:auto minmax(0,auto) auto;
 inset:calc(var(--app-header-height,76px) + var(--space-md)) var(--space-md) auto auto;width:min(26rem,calc(100% - 2 * var(--space-md)));
 max-height:calc(100dvh - var(--app-header-height,76px) - 2 * var(--space-md));background:var(--floating-paper);box-shadow:var(--toast-shadow)}
@media(min-width:64rem) {#appUpdateNotice[data-updated] {inset-inline-end:var(--space-xl)}}
#appUpdateNotice[data-updated][data-fading][inert] {height:auto;overflow:visible;padding-block:var(--space-xs);margin:0;border-block-width:1px;
 transition:opacity 400ms ease-out,visibility 0s linear 400ms,display 0s linear 400ms allow-discrete}
@media(prefers-reduced-motion:reduce) {#appUpdateNotice[data-updated][data-fading][inert] {transition:none}}
.app-update-notes {min-height:0;max-height:min(17rem,45vh);overflow:auto;overscroll-behavior:contain;margin-block-start:var(--space-xs);margin-inline-end:var(--space-sm);
 padding:var(--space-sm) var(--space-sm) var(--space-sm) 0;border-block:1px solid var(--surface-divider);
 font-size:var(--type-small);line-height:var(--leading-small,1.45);color:var(--ink);overflow-wrap:anywhere}
.app-update-notes:focus-visible {outline:2px solid var(--focus);outline-offset:2px}
.app-update-notes h3 {margin:var(--space-md) 0 var(--space-xs);font-size:var(--type-small);font-weight:var(--weight-medium)}
.app-update-notes h3:first-child {margin-top:0}
.app-update-notes :is(ul,ol) {margin:0;padding-inline-start:1.2em}
.app-update-notes li+li {margin-top:var(--space-xs)}
.app-update-notes p {margin:var(--space-xs) 0}
.app-update-notes strong {font-weight:var(--weight-medium)}
.app-update-notes code {font-family:var(--mono);font-size:.92em}
.app-update-notes a {color:var(--accent);text-decoration:underline;text-decoration-thickness:1px;text-underline-offset:3px}
.app-update-copy p {margin:.25em 0 0;color:var(--muted)}
.app-update-copy strong {display:block}
#appUpdateDetail {text-wrap:balance}
.app-update-actions {display:flex;flex-wrap:wrap;align-items:center;gap:var(--space-xs);margin-top:var(--space-sm)}
#appUpdateApply {padding-inline:var(--space-sm)}
:is(#appUpdateApply,#settingsAppUpdate,#releaseReaderApply)[aria-disabled=true] {cursor:progress}
#appUpdateDismiss {padding-inline:var(--space-xs)}
button.app-update-action {--pill-fill:var(--update-fill);--pill-ink:var(--update-ink);--pill-hover:color-mix(in srgb,var(--update-fill) 90%,var(--ink));--pill-pressed:color-mix(in srgb,var(--update-fill) 82%,var(--ink))}
[data-settings-section=general] .settings-actions {margin-top:0}
[data-settings-section=general] .settings-task-row.app-version-card {display:flex;flex-wrap:wrap;align-items:center;gap:var(--space-md);padding:var(--space-md);border:1px solid var(--surface-edge);border-radius:var(--radius)}
.app-version-card .settings-row-copy {flex:1 1 12rem}
[data-settings-section=general] {container:general-card/inline-size}
[data-settings-section=general] .settings-task-row.app-version-card {display:grid;grid-template-columns:48px minmax(0,1fr) auto;grid-template-areas:"logo copy actions";align-items:center;gap:var(--space-sm) var(--space-lg);padding:var(--space-lg)}
.app-version-card>img {grid-area:logo;width:48px;height:48px}
.app-version-card>.settings-row-copy {grid-area:copy;min-width:0}
/* Pills keep 44px targets around a 32px face, so stacked faces already sit 12px apart. */
.settings-actions.app-version-actions {grid-area:actions;display:grid;justify-items:stretch;gap:0}
.app-version-actions>[hidden] {display:none}
.app-version-actions>:is(button,.button-link) {width:100%;white-space:nowrap}
/* Just updated: the installed notes take the success role until they're opened. */
.release-notes-pill[data-fresh] {--pill-fill:color-mix(in srgb,var(--success) 14%,var(--paper));--pill-border:var(--success);--pill-hover-border:var(--success);
 --pill-hover:color-mix(in srgb,var(--success) 22%,var(--paper));--pill-pressed:color-mix(in srgb,var(--success) 30%,var(--paper));--pill-ink:var(--ink)}
@container general-card (width < 34rem) {
 [data-settings-section=general] .settings-task-row.app-version-card {grid-template-areas:"logo copy" ". actions";grid-template-columns:48px minmax(0,1fr);align-items:start}
 .settings-actions.app-version-actions {display:flex;flex-wrap:wrap;justify-content:flex-start;gap:0 var(--space-sm)}
 .app-version-actions>:is(button,.button-link) {width:auto}
}
#appUpdateAutoRow.settings-task-row{grid-template-columns:minmax(0,1fr) auto;align-items:center}
#appUpdateFence {box-sizing:border-box;width:min(21rem,calc(100vw - 2rem));padding:var(--space-lg);border:1px solid var(--rule);border-radius:var(--radius-dialog);color:var(--ink);background:var(--paper)}
#appUpdateFence:focus-visible {outline:2px solid var(--focus);outline-offset:-2px}
@media(forced-colors:active) {#appUpdateFence:focus-visible {outline-color:Highlight}}
#appUpdateFence h2 {margin:0;font-size:var(--type-section);line-height:var(--leading-heading)}
.app-update-title {display:flex;align-items:center;gap:var(--space-sm)}
#appUpdateFence[open]:has(#appUpdateActivity:not([hidden])) {display:grid;place-content:center;justify-items:center;inset:0;width:100%;height:100%;max-width:none;max-height:none;margin:0;padding:var(--space-md);border:0;border-radius:0;background:transparent;box-shadow:none}
#appUpdateFence:has(#appUpdateActivity:not([hidden]))::backdrop {background:color-mix(in srgb,var(--page) 93%,transparent)}
#appUpdateFence:has(#appUpdateActivity:not([hidden])) .app-update-title {flex-direction:column;gap:var(--space-md);text-align:center}
#appUpdateFence:has(#appUpdateActivity:not([hidden])) h2 {font:var(--weight-regular) var(--type-reading)/var(--leading-ui) var(--font)}
#appUpdateFence:has(#appUpdateActivity:not([hidden])):focus-visible {outline:none}
#appUpdateActivity {display:grid;place-items:center;border-radius:var(--radius)}
#appUpdateActivity>* {grid-area:1/1}
#appUpdateActivity>.update-mark {width:6rem;height:6rem;overflow:visible}
/* The outline uses the control-border role so the unfilled mark stays visible (>=3:1) on every palette. */
.update-mark-track {fill:none;stroke:var(--control);stroke-width:4;stroke-linejoin:round}
.update-mark-light {fill:none;stroke:var(--wire-brand-high);stroke-width:7;stroke-linecap:round;stroke-dasharray:13 87;opacity:0}
:root[data-evidence-theme=dark] .update-mark-light {stroke:var(--wire-brand-dark-high)}
@media(prefers-color-scheme:dark) {:root:not([data-evidence-theme]) .update-mark-light {stroke:var(--wire-brand-dark-high)}}
#appUpdateFence[open] .update-mark-light {opacity:1;animation:wire-update-trace 2.6s linear infinite}
@keyframes wire-update-trace {to {stroke-dashoffset:-100}}
#appUpdateLevel {transform:translateY(136px);transition:transform .9s cubic-bezier(.16,1,.3,1)}
#appUpdateActivity[data-step="1"] #appUpdateLevel {transform:translateY(103px)}
#appUpdateActivity[data-step="2"] #appUpdateLevel {transform:translateY(72px)}
#appUpdateActivity[data-step="3"] #appUpdateLevel {transform:translateY(42px)}
#appUpdateActivity[data-step="4"] #appUpdateLevel {transform:translateY(15px)}
#appUpdateActivity[data-step="5"] #appUpdateLevel {transform:none}
.update-mark-done {opacity:0;transition:opacity .3s}
.update-mark-done circle {fill:var(--success)}
.update-mark-done path {fill:none;stroke:var(--paper);stroke-width:3.2;stroke-linecap:round;stroke-linejoin:round;stroke-dasharray:18;stroke-dashoffset:18;transition:stroke-dashoffset .5s .15s ease-out}
#appUpdateActivity[data-step="5"] .update-mark-done {opacity:1}
#appUpdateActivity[data-step="5"] .update-mark-done path {stroke-dashoffset:0}
#appUpdateFence[open] #appUpdateActivity[data-step="5"] .update-mark-light {animation:none;opacity:0}
/* Each step is as wide as its name, with the same space between neighbours, so the gaps
   read evenly. The current step's tint stays inside its own padding and never changes
   its weight, so the row doesn't move as the update moves on. */
.update-steps {display:flex;justify-content:center;column-gap:var(--space-sm);width:max-content;max-width:100%;margin:var(--space-md) auto 0;padding:0;list-style:none;color:var(--muted);font-size:var(--type-caption);line-height:var(--leading-caption)}
.update-steps li {display:flex;align-items:center;justify-content:center;gap:var(--space-xs);padding:2px var(--space-sm);border-radius:var(--radius-pill);white-space:nowrap}
.update-steps li::before {content:"";flex:none;box-sizing:border-box;width:7px;height:7px;border:1.5px solid currentColor;border-radius:50%}
.update-steps li[data-state=done] {color:var(--success)}
.update-steps li[data-state=done]::before {background:currentColor}
.update-steps li[data-state=current] {color:var(--ink);background:color-mix(in srgb,var(--ink) 7%,transparent)}
/* Narrow screens wrap three over two, centered: the empty full-width item breaks the line. */
@media(width < 30rem) {
 .update-steps {flex-wrap:wrap;row-gap:calc(var(--space-xs) / 2);width:100%}
 .update-steps::after {content:"";order:1;flex-basis:100%}
 .update-steps li:nth-child(n+4) {order:2}
}
.update-steps li[data-state=current]::before {background:currentColor;animation:wire-update-step 1.4s ease-in-out infinite}
@keyframes wire-update-step {50% {transform:scale(1.45)}}
#appUpdateFence:not(:has(#appUpdateActivity:not([hidden]))) #appUpdateSteps {display:none}
@media(prefers-reduced-motion:reduce) {
 .update-mark-light {display:none}
 #appUpdateLevel,.update-mark-done,.update-mark-done path {transition:none}
 .update-steps li[data-state=current]::before {animation:none}
}
#appUpdateFence:focus-visible #appUpdateActivity {outline:2px solid var(--focus);outline-offset:4px}
.update-spinner {width:1.125em;height:1.125em;flex:none;border:2px solid var(--rule);border-top-color:var(--ink);border-radius:50%}
#appUpdateCheck {display:inline-grid;place-items:center}
#appUpdateCheck>span {grid-area:1 / 1}
#appUpdateCheck[aria-busy=true] .check-action-label {visibility:hidden}
.check-action-pending {display:inline-flex;align-items:center;gap:var(--space-sm)}
#appUpdateCheck[aria-busy=true] .update-spinner {animation:wire-update-spin .9s linear infinite}
@keyframes wire-update-spin {to {transform:rotate(1turn)}}
@media(prefers-reduced-motion:reduce) {#appUpdateCheck[aria-busy=true] .update-spinner {animation:none}}
#appUpdateHint {margin:.25em 0 0 calc(1.125em + var(--space-sm));color:var(--muted)}
#appUpdateHint:empty {display:none}
#appUpdateFence:has(#appUpdateActivity[hidden]) #appUpdateHint {margin-inline-start:0}
#appUpdateFence:has(#appUpdateActivity:not([hidden])) #appUpdateHint {display:block;max-width:32rem;min-height:calc(2em * var(--leading-ui));margin:var(--space-xs) auto 0;text-align:center;text-wrap:balance}
#appUpdateFence[open] ~ #loading {visibility:hidden}
#appUpdateRecover {margin-top:var(--space-md)}
.assessment-inline-recovery>.assessment-recovery {margin:12px 0 0}
:is(.settings-view,#workspace:has(>#settingsView:not([hidden]))) {
 --settings-title-size:1.5rem;--settings-title-leading:1.25;--settings-title-tracking:-.025em;
 --settings-field-radius:10px;--settings-nav-radius:8px;
}
#workspace:has(>#settingsView:not([hidden]))>.page-heading #pageTitle {font-size:var(--settings-title-size);line-height:var(--settings-title-leading);letter-spacing:var(--settings-title-tracking)}
.settings-view {--pill-border:var(--control);max-width:70rem;container:settings / inline-size}
.settings-status-link {margin:8px 0 0;color:var(--muted)}
#firstCollectionActivity {margin-bottom:20px}
.settings-status-link a {display:inline-flex;align-items:center;min-height:44px}
#workspace>#collectionStatusView {max-width:64rem}
.collection-status-view {min-width:0;container:collection-status / inline-size}
.collection-status-view,.collection-status-view p,.collection-status-view summary {font-size:var(--type-reading);line-height:var(--leading-reading)}
.collection-status-view label {font-size:var(--type-small);line-height:var(--leading-control)}
.collection-status-view :is(input,button,select,.select-trigger) {font-size:var(--type-control);line-height:var(--leading-control)}
.collection-status-view summary,.collection-status-view button,.collection-status-view .button-link {min-height:44px}
.collection-status-view p,.collection-status-view summary {overflow-wrap:anywhere}
.collection-status-view p {text-wrap:pretty}
.collection-status-view .collection-issues-body {background:none;padding:0}
.collection-status-view .history-reason {background:var(--canvas);margin-top:8px}
.collection-status-view .settings-advanced {padding:0 16px}
.collection-status-view .collection-status-details {margin:0}
.collection-health-heading {display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px 24px}
.collection-health-heading h2 {min-width:0}
.collection-status-view #collectionTimes {margin-top:16px;font-size:var(--type-small)}
.collection-status-view #collectionCoverageCounts {margin-top:12px}
.collection-status-actions {display:flex;flex-wrap:wrap;align-items:center;gap:4px 24px;margin-top:12px}
.collection-status-actions a,.history-chat-link {display:inline-flex;align-items:center;min-height:44px;width:fit-content;max-width:100%;overflow-wrap:anywhere}
.collection-status-view .scoped-search {margin-block:20px 16px}
.collection-status-view .search-capsule {max-width:32rem}
.collection-status-view .scoped-search>label {margin-bottom:4px}
.collection-status-view .scoped-search p {margin-top:4px}
.collection-status-view .scoped-search .settings-help {max-width:66ch}
.collection-status-view .collection-issues>.collection-issues-body>p.settings-help {margin-top:16px}
.collection-status-view .history-issue-detail {padding-left:0}
.collection-status-view #collectionIssueLabel {font-size:var(--type-reading);font-weight:600}
.collection-status-view #collectionIssueCounts:not([hidden]) {display:flex;flex-wrap:wrap;column-gap:var(--space-lg);row-gap:var(--space-sm)}
#collectionIssueCounts>.history-status-count {min-width:0;overflow-wrap:anywhere}
#collectionIssueCounts .history-status-value {color:var(--ink);font-weight:var(--weight-strong)}
.collection-status-view .collection-issues[data-severity=error] #collectionIssueLabel {color:var(--danger)}
.collection-status-view .history-reason>summary {text-wrap:pretty}
.collection-status-view .facts {max-width:100%;grid-template-columns:minmax(0,2fr) minmax(0,1fr);font-size:1rem;line-height:1.5}
@container collection-status (max-width:36rem) {
 .collection-status-view .facts,.collection-status-view .settings-diagnostics {grid-template-columns:minmax(0,1fr);gap:4px}
 .collection-status-view .facts dd,.collection-status-view .settings-diagnostics dd {margin-bottom:12px}
}
.settings-layout {display:grid;grid-template-columns:minmax(0,14rem) minmax(0,1fr);gap:var(--space-2xl);align-items:start}
.settings-content,.settings-rail,.settings-categories,.settings-search {min-width:0}
.settings-rail {position:sticky;top:calc(var(--app-header-height,80px) + var(--space-lg));max-height:calc(100dvh - var(--app-header-height,80px) - 32px);overflow:auto;padding:8px;margin:-8px}
.settings-content {max-width:48rem;padding:24px 28px;background:var(--paper);border-radius:12px;container:settings-pane / inline-size}
.settings-categories {padding:0}
.settings-categories>summary {display:none}
.settings-categories nav,.settings-default-links {display:flex;flex-direction:column}
.settings-default-links {margin-block-start:var(--space-lg)}
.settings-categories a {position:relative;display:flex;align-items:center;gap:var(--space-sm);min-height:44px;padding:var(--space-md);border:0;border-radius:var(--settings-nav-radius);background:transparent;color:var(--muted);font-size:var(--type-control);line-height:var(--leading-control);font-weight:var(--weight-medium);text-decoration:none;overflow-wrap:anywhere}
.settings-categories a>.wire-icon {width:1.125rem;height:1.125rem;margin-top:0;flex:none}
.settings-category-label {min-width:0;overflow-wrap:anywhere}
.settings-categories a[aria-current=page] {background:transparent;color:var(--ink);font-weight:var(--weight-medium);box-shadow:none}
.settings-categories a[aria-current=page]::before {content:"";position:absolute;inset-inline-start:0;width:2px;height:1.25em;border-radius:2px;background:currentColor}
.settings-categories>summary {padding:10px 12px;background:var(--canvas);color:var(--ink);border:0;border-radius:var(--settings-nav-radius);cursor:pointer;min-height:44px;overflow-wrap:anywhere}
.settings-view .settings-search {width:100%;margin:0 0 var(--space-md)}
.settings-search .search-capsule {--settings-search-clear-size:max(44px,calc(1rem + 22px));isolation:isolate;max-width:32rem}
.settings-search .search-capsule::before {content:"";position:absolute;inset:6px 0;z-index:-1;pointer-events:none;border:1px solid var(--control);border-radius:var(--settings-field-radius);background:var(--paper)}
:root .settings-search .search-capsule input.search-capsule-input {min-height:44px;padding:12px var(--settings-search-clear-size) 12px calc(1rem + 18px);border:0;border-radius:var(--settings-field-radius);background:transparent;box-shadow:none;outline:none;transition:none}
.settings-search .search-capsule:has(input:hover)::before {border-color:var(--ink)}
.settings-search .search-capsule:has(input:focus-visible)::before {outline:2px solid var(--focus);outline-offset:0}
.settings-search .wire-search-icon {inset-inline-start:10px}
.settings-search .wire-search-icon .wire-icon,.settings-search .search-capsule-clear .wire-icon {width:1rem;height:1rem}
:root .settings-search .search-capsule-clear {inline-size:var(--settings-search-clear-size);margin-inline-end:0;border-radius:var(--settings-field-radius)}
.settings-rail .settings-status-link {display:flex;flex-direction:column;align-items:flex-start;padding:12px;font-size:var(--type-small);line-height:var(--leading-ui)}
.scoped-search {margin-block:16px;min-width:0}
.scoped-search>label {display:block;font-weight:600;margin-bottom:6px}
.search-input-row {display:flex;align-items:center;gap:8px}
.search-input-row input {flex:1;min-width:0;width:100%;min-height:44px}
.search-input-row button {flex:none;min-height:44px}
.scoped-search p {margin-top:6px;color:var(--muted)}
.search-count {font-size:var(--type-body)}
.settings-search-results,.settings-search-results ul {list-style:none;padding:0}
.settings-search-results {margin:16px 0 0;display:grid;gap:20px}
.settings-search-heading {display:flex;align-items:baseline;gap:8px;font-size:var(--type-control);font-weight:var(--weight-medium);line-height:var(--leading-control);color:var(--ink)}
.settings-search-heading>.wire-icon {width:1.125rem;height:1.125rem;flex:none;align-self:center;color:var(--muted)}
.settings-search-heading>span {min-width:0;overflow-wrap:anywhere}
.settings-search-results ul {margin:4px 0 0 1.125rem}
.settings-search-results a {position:relative;display:grid;align-content:center;gap:2px;min-height:44px;padding:8px 8px 8px 10px;border-radius:var(--settings-nav-radius);color:var(--muted);font-size:var(--type-control);line-height:var(--leading-control);font-weight:var(--weight-regular);overflow-wrap:anywhere}
.settings-search-results a[aria-current=location] {color:var(--ink)}
.settings-rail :is(.settings-categories,.settings-search-results) a:hover {background:var(--hover);color:var(--ink)}
.settings-rail :is(.settings-categories,.settings-search-results) a:active {background:var(--accent-pressed);color:var(--ink)}
.settings-search-results a[aria-current=location]::before {content:"";position:absolute;inset-inline-start:0;top:50%;transform:translateY(-50%);width:2px;height:1.25em;border-radius:2px;background:currentColor}
.settings-search-availability {font-size:var(--type-caption);color:var(--muted)}
.settings-search-results mark {color:inherit;background:var(--accent-soft);font-weight:var(--weight-medium)}
@media(forced-colors:active) {
 .settings-search .search-capsule::before {background:Canvas;border-color:CanvasText}
 .settings-search .search-capsule:has(input:focus-visible)::before {outline-color:Highlight}
 .settings-search-results a[aria-current=location]::before {background:Highlight;forced-color-adjust:none}
}
.settings-target {scroll-margin-block:20px}
.settings-target:where(:focus) {outline:2px solid var(--focus);outline-offset:4px}
@container settings (max-width:52rem) {
 .settings-layout {grid-template-columns:minmax(0,1fr);gap:20px}
 .settings-rail {position:static;max-height:none;overflow:visible;padding:0;margin:0}
 .settings-categories {padding:0;border-inline-end:0}
 .settings-categories>summary {display:list-item;list-style-position:inside}
 .settings-categories nav {margin-top:8px}
 .settings-content {max-width:none;padding:24px}
 .settings-rail .settings-status-link {padding:0;margin:0}
 .settings-section-heading {flex-wrap:wrap}
}
.settings-view,.settings-view p,.settings-view summary {font-size:var(--type-body);line-height:var(--leading-ui)}
.settings-view label {font-size:var(--type-small);line-height:var(--leading-control)}
.settings-view :is(input,select,button,.select-trigger) {font-size:var(--type-control);line-height:var(--leading-control)}
.settings-view :is(button,a.button-link):not(.icon-only,.select-trigger,.theme-trigger,.ux-help,.ux-copy):focus-visible {outline:none}
.settings-view :is(button,a.button-link):not(.icon-only,.select-trigger,.theme-trigger,.ux-help,.ux-copy):focus-visible::before {outline:2px solid var(--focus);outline-offset:2px}
.settings-view .ux-disabled-help:focus-visible:has(>button:not(.icon-only,.select-trigger,.theme-trigger,.ux-help,.ux-copy)) {outline:none}
.settings-view .ux-disabled-help:focus-visible>button:not(.icon-only,.select-trigger,.theme-trigger,.ux-help,.ux-copy)::before {outline:2px solid var(--focus);outline-offset:2px}
.settings-view :is(#checkActivity,#refreshBtn,#freshStoredRead) {gap:var(--pill-gap)}
.settings-view :is(#checkActivity,#refreshBtn,#freshStoredRead)>.wire-icon {width:1rem;height:1rem}
.settings-view #reloadSettings {margin-bottom:16px}
.settings-view input[type=text] {border-radius:var(--settings-field-radius)}
.settings-section {padding:24px;background:var(--paper);border-radius:var(--radius);margin-bottom:20px}
.settings-section h2 {font-size:var(--type-section);line-height:var(--leading-section)}
.settings-section h3 {font-size:var(--type-body);line-height:var(--leading-ui)}
.settings-view .settings-section {padding:0;background:transparent;border:0;border-radius:0;margin:0}
.settings-view .settings-section>h2 {margin:0}
.settings-view .settings-section>h2:has(+ :is(.settings-reply-row,.settings-group,.settings-theme-row,.app-version-card)) {margin-bottom:20px}
.settings-view .settings-section>h2,.settings-view .settings-section-heading h2 {font-size:1.25rem;font-weight:var(--weight-medium);line-height:var(--leading-heading);letter-spacing:-.015em}
.settings-view .settings-section>.settings-intro {margin:8px 0 24px;color:var(--muted);max-width:62ch}
.settings-nav-group {margin-block-end:var(--space-sm);padding-inline:var(--space-md);color:var(--ink);font-size:var(--type-small);line-height:var(--leading-control);font-weight:var(--weight-strong)}
.settings-view .page-default-field {min-width:0;margin:0;padding:0;border:0}
.settings-view .page-default-field+.page-default-field {margin-top:1.5rem;padding-top:1.25rem;border-top:1px solid var(--rule)}
.page-default-field>legend,.page-default-field>label {display:block;padding:0;font-size:var(--type-reading);font-weight:var(--weight-strong)}
.settings-view .page-default-field>.settings-help {margin:.35rem 0 .65rem}
.page-default-field>.select-control {width:min(100%,22rem)}
.analyze-layout-editor {display:grid;grid-template-columns:minmax(0,1fr) minmax(13rem,.8fr);align-items:start;gap:var(--space-lg);overflow-anchor:none}
.analyze-layout-field ol {min-width:0;margin:0;padding-inline-start:1.75rem;border-block:1px solid var(--rule)}
.layout-preview {display:grid;align-self:stretch;grid-template-columns:minmax(0,1fr);grid-template-rows:auto 1fr;margin:0;padding:12px;background:var(--canvas);border-radius:var(--radius-small);min-width:0}
.layout-preview figcaption {margin:0 0 8px;font-size:var(--type-small);font-weight:var(--weight-medium);color:var(--ink)}
.layout-preview-grid,.layout-preview-size {grid-area:2/1;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));grid-auto-rows:1fr;gap:4px}
.layout-preview-size {visibility:hidden;pointer-events:none;grid-template-rows:repeat(var(--preview-rows),1fr)}
.layout-preview-labels {display:grid}
.layout-preview-labels>span {grid-area:1/1}
:is(.layout-preview-grid,.layout-preview-size)>div {display:grid;grid-template-columns:minmax(0,1fr);justify-items:start;align-content:center;gap:4px;padding:3px 8px;border:1px solid transparent;border-radius:4px;background:var(--paper);color:var(--ink);font-size:var(--type-caption);line-height:var(--leading-control);overflow-wrap:anywhere}
.layout-preview-grid>[data-full-row] {grid-column:1/-1}
.layout-preview-grid>[data-moved] {border-color:var(--accent);background:var(--accent-soft)}
.layout-preview svg {display:block;width:2.75rem;height:1.25rem;max-width:100%;fill:currentColor;color:var(--accent)}
.layout-preview-grid>[data-tile=interactions] svg {width:65%}
@container settings (max-width:60rem) {
 .layout-preview-grid,.layout-preview-size {grid-template-columns:minmax(0,1fr)}
 :is(.layout-preview-grid,.layout-preview-size)>div {grid-template-columns:minmax(0,1fr) auto;align-items:center}
 .layout-preview svg {width:2.25rem;height:1rem}
 .layout-preview-grid>[data-tile=interactions] svg {width:2.25rem}
}
@container settings (min-width:60.001rem) and (max-width:64rem) {
 body:not(.wire-frontend-react) .layout-preview-grid[data-standard] {grid-template-columns:minmax(0,1fr)}
}
@container settings (min-width:40.001rem) and (max-width:60rem) {
 .wire-frontend-react :is(.layout-preview-grid[data-standard],.layout-preview-size) {grid-template-columns:repeat(2,minmax(0,1fr))}
}
@container settings-pane (max-width:34rem) {
 .analyze-layout-editor {grid-template-columns:minmax(0,1fr);gap:var(--space-sm)}
 .layout-preview {grid-row:1}
 .layout-preview-grid,.layout-preview-size {gap:2px}
 :is(.layout-preview-grid,.layout-preview-size)>div {padding:2px 8px}
}
@container settings (max-width:40rem) {
 .layout-preview-size {display:none}
 .layout-preview-grid {grid-auto-rows:auto}
}
@media(forced-colors:active) {
 .layout-preview-grid>[data-tile] {border-color:CanvasText}
 .layout-preview-grid>[data-moved] {outline:2px solid Highlight;outline-offset:-2px}
}
.analyze-layout-field li+li {border-top:1px solid var(--rule)}
.analyze-layout-field li::marker {font-variant-numeric:tabular-nums;color:var(--muted);font-size:var(--type-small)}
.analyze-layout-field li>div,.analyze-layout-actions {display:flex;align-items:center;gap:4px}
.analyze-layout-field li span {flex:1;min-width:0}
.analyze-layout-field li button {min-width:44px;min-height:44px}
.analyze-layout-field li button:disabled {visibility:hidden}
.analyze-layout-actions {justify-content:space-between;flex-wrap:wrap;margin-top:8px}
.analyze-layout-actions a {display:inline-flex;align-items:center;min-height:44px}
.page-default-formats {display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,9rem),1fr));gap:0 .75rem}
.page-default-formats label {display:flex;align-items:center;gap:.55rem;min-height:44px;cursor:pointer}
.page-default-formats input[type=checkbox] {margin:0;min-height:0;width:1rem;height:1rem;accent-color:var(--toggle-on)}
.settings-section-heading {display:flex;align-items:baseline;justify-content:space-between;gap:24px;margin-bottom:24px}
.settings-section-heading p,.settings-help {color:var(--muted)}
.settings-section p {margin-top:8px;max-width:70ch}
.settings-section .settings-help {font-size:var(--type-small);line-height:var(--leading-ui)}
#sourceMicrosoftProgress {white-space:pre-line}
.settings-view .settings-section-heading p {font-size:var(--type-reading);line-height:var(--leading-reading)}
.connection-status {font-weight:var(--weight-medium);color:var(--ink);overflow-wrap:anywhere}
.settings-source-state {display:flex;flex-wrap:wrap;gap:4px 8px;align-items:baseline}
.settings-value-label {color:var(--muted);font-size:var(--type-small);font-weight:var(--weight-regular)}
.approved-label {color:var(--success);margin-left:12px}
.settings-actions {display:flex;flex-wrap:wrap;gap:8px;margin-top:16px;align-items:center}
.settings-view :is(.settings-actions,.assessment-control-actions) {justify-content:flex-start}
.settings-view button,.settings-view input,.settings-view summary {min-height:44px}
.settings-view button {white-space:normal}
.settings-advanced {margin-top:16px;border-top:1px solid var(--rule)}
.settings-advanced>summary {padding-block:12px;color:var(--muted)}
.settings-paths,.settings-diagnostics {display:grid;grid-template-columns:minmax(120px,1fr) minmax(0,3fr);gap:8px 20px;margin:8px 0 16px}
.settings-view .settings-paths {grid-template-columns:minmax(0,1fr);gap:4px}
.settings-view .settings-paths dd {margin-bottom:12px;min-height:0}
.settings-paths dt,.settings-diagnostics dt {color:var(--muted)}
.settings-paths dd,.settings-diagnostics dd {margin:0;overflow-wrap:anywhere;min-width:0}
.settings-paths dd {font:var(--weight-regular) var(--type-reading)/var(--leading-reading) var(--font);white-space:break-spaces;min-height:44px}
.settings-paths dt {align-self:start;font:inherit}
.source-editor h4 {margin:0;font:var(--weight-strong) var(--type-body)/var(--leading-ui) var(--font)}
.settings-field {display:flex;flex-direction:column;gap:6px;min-width:0}
.source-editor .settings-field p {margin-top:0}
.source-editor input[type=text] {box-sizing:border-box;width:100%;min-height:44px;padding:8px 14px;border:1px solid var(--control);border-radius:var(--settings-field-radius,var(--radius-small));font-family:var(--font);font-size:var(--type-control);line-height:var(--leading-control)}
.source-editor input[type=text]:focus-visible {outline:2px solid var(--focus);outline-offset:3px}
.settings-field input {width:100%}
.source-path-choice {display:flex;align-items:center;gap:var(--space-sm)}
.source-path-choice input {flex:1;min-width:0}
.source-path-choice button {flex:none;min-height:44px}
.settings-view .select-control {max-width:100%}
.settings-preferences {display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:20px;margin-top:20px}
.settings-preferences .select-control {width:100%}
.settings-view .settings-subheading {font-size:var(--type-reading)}
.settings-view p,.settings-view summary {overflow-wrap:anywhere}
.settings-view :is(.settings-display-field,.settings-task-row) {display:grid;grid-template-columns:minmax(0,1fr) fit-content(45%);align-items:baseline;gap:8px 24px;padding-block:20px;border-top:1px solid var(--rule)}
.settings-preferences .settings-field>label {padding:0;font-size:var(--type-small);font-weight:var(--weight-medium)}
.settings-display-field>.select-control {align-self:baseline;justify-self:end;max-width:100%}
.settings-display-field>:is(.settings-help,.notice) {grid-column:1/-1;margin:0}
.settings-task-row {margin-top:0}
.settings-row-copy {min-width:0}
.settings-row-copy h3,.settings-row-copy h3 label {margin:0;font-size:var(--type-reading);line-height:var(--leading-ui);font-weight:var(--weight-strong)}
.settings-row-copy p,.settings-row-copy .settings-help {color:var(--muted);margin:6px 0 0;max-width:52ch}
.settings-task-row>:is(button,.button-link,.ux-disabled-help) {justify-self:end;max-width:100%}
#approvedConnection>p {margin:0}
#approvedConnection {display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:4px 16px}
#approvedConnection>.settings-actions {margin-top:0}
.settings-group {margin:0;padding-block:20px;border-top:1px solid transparent}
.settings-view .settings-group {padding-block:20px;border-top-color:var(--rule)}
.settings-group-heading {display:flex;flex-wrap:wrap;align-items:baseline;justify-content:space-between;gap:8px 16px;margin-bottom:12px}
.settings-view :is(.settings-group h3,.fresh-activity>h3) {font-size:var(--type-reading);font-weight:var(--weight-strong);margin:0}
.settings-view .fresh-activity {display:grid;grid-template-columns:auto minmax(0,1fr) auto;column-gap:var(--space-md);margin:0;padding-block:var(--space-md);border-top:1px solid var(--rule)}
.settings-view .fresh-activity>h3 {display:flex;align-items:center;grid-column:1;grid-row:1/span 2;align-self:start;min-height:44px;margin:0}
.settings-view .fresh-activity:has(#checkActivity[hidden])>h3 {min-height:0}
.settings-view .fresh-controls {display:contents}
.settings-view .fresh-controls>:is(#checkActivity,.ux-disabled-help) {grid-column:3;grid-row:1/span 2;justify-self:end;align-self:start;margin-inline-start:var(--space-md)}
.settings-view .fresh-details {display:none}
/* Like Collection above it, the check names its effect and latest result beside its heading. The heading and
   Refresh hold the first line: a short result centres on it, a longer one starts there and grows downward. */
.settings-view .settings-refresh-context {grid-column:2;grid-row:1/span 2;align-self:center;margin:0;color:var(--muted)}
.settings-view .fresh-result {grid-column:2;grid-row:1/span 2;align-self:center;margin-top:0}
@container settings-pane not (max-width:34rem) {
 /* A lone result keeps its first line level with the heading text, whatever its length. */
 .settings-view .fresh-activity:not(:has(#settingsRefreshContext:not([hidden]))) .fresh-result {padding-block:max(0px,calc((44px - 1lh) / 2))}
 .settings-view .fresh-activity:has(#settingsRefreshContext:not([hidden])):has(#freshResult:not([hidden])) .settings-refresh-context {grid-row:1;align-self:end}
 .settings-view .fresh-activity:has(#settingsRefreshContext:not([hidden])):has(#freshResult:not([hidden])) .fresh-result {grid-row:2;align-self:start}
}
.fresh-result-summary {display:flex;flex-wrap:wrap;align-items:baseline;gap:4px 16px}
.fresh-result-summary #freshChecked {font-size:var(--type-small);font-weight:var(--weight-regular)}
.settings-view .fresh-result-summary>p {margin:0}
.settings-view #freshCoverageAnnouncement {display:block;margin-top:4px;color:var(--muted);font-size:var(--type-small)}
.settings-view .fresh-result-meta {gap:0 16px}
.settings-group-heading .connection-status {font-size:var(--type-small)}
#approvedConnection {padding:0;border:0}
#connectionPreferences .settings-preferences .settings-field {padding-block:0;border:0}
#connectionPreferences #preferenceActions {margin-top:16px;padding-top:0}
.settings-chat-states .settings-task-row {grid-template-columns:minmax(0,1fr) auto;align-items:center;padding-block:var(--space-md)}
.settings-view .settings-chat-states .settings-task-row:first-child {padding-top:0;border-top:0}
.settings-view .settings-chat-states .settings-task-row:last-child {padding-bottom:0}
.settings-chat-states h4 {margin:0;font-size:var(--type-reading)}
.settings-view .settings-chat-states .settings-help {margin:4px 0 0;max-width:62ch}
.settings-view #connectionPreferences {padding-bottom:0}
.settings-view .settings-collection-state {border:0;padding-block:0 var(--space-sm);align-items:center}
.settings-view #connectionTitle {margin-bottom:var(--space-lg)}
.settings-view .settings-collection-state .connection-status {color:var(--muted);font-weight:var(--weight-regular)}
.settings-view #approvedConnection {justify-self:end}
.source-list-heading {display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:4px 16px;padding-top:var(--space-lg);margin-top:var(--space-lg);border-top:1px solid var(--rule)}
.settings-view .source-list-heading h3 {margin:0;font-size:var(--type-reading);font-weight:var(--weight-strong)}
.source-list-heading button {display:inline-flex;align-items:center;gap:8px}
.source-list-heading button svg {color:var(--muted)}
.collection-state-line {display:flex;flex-wrap:wrap;align-items:baseline;gap:4px 12px}
.settings-view .collection-state-line>p {margin:0}
/* The sources read as one list: rows share their dividers instead of each carrying its own card. */
.settings-view .source-block {padding:0 var(--space-lg);border:1px solid var(--surface-edge);border-radius:0;background:var(--paper);transition:var(--control-paint-transition)}
.settings-view .source-block~.source-block {margin-top:-1px}
.settings-view .source-block:not(.source-block~.source-block) {border-start-start-radius:var(--radius);border-start-end-radius:var(--radius)}
.settings-view .source-block:not(:has(~.source-block:not([hidden]))) {border-end-start-radius:var(--radius);border-end-end-radius:var(--radius)}
.settings-view .source-block:hover {position:relative}
.settings-view #sourceFoldControls {margin-top:0;margin-bottom:var(--space-sm);padding-top:var(--space-md)}
.settings-view .source-block:not(.source-upcoming):hover {border-color:var(--control)}
.settings-view .source-block:has(>.source-block-heading .source-toggle[aria-expanded=false]):hover {background:var(--hover)}
.settings-view .source-block:has(>.source-block-heading .source-toggle[aria-expanded=false]):active {background:var(--pill-pressed)}
.settings-view .source-block:has(>.source-block-heading .source-toggle[aria-expanded=false]) .source-toggle:hover .source-toggle-chevron {background:transparent}
.settings-view .source-block-body {padding-bottom:var(--space-sm)}
.settings-view .source-block-heading {min-height:44px}
.settings-view .source-block-heading:has(.source-run,.source-connect) {flex-wrap:wrap}
.settings-view .source-block-heading:has(.source-run,.source-connect) .source-block-summary {min-width:0;margin-inline-start:auto;text-align:end}
.settings-view .source-run {width:auto;height:auto;max-width:100%;min-width:0;gap:var(--space-sm);padding-inline-start:var(--space-sm);margin:0;margin-inline-start:auto}
.settings-view .source-run-state {min-width:0;color:var(--ink);font:var(--weight-medium) var(--type-control)/var(--leading-control) var(--font);overflow-wrap:anywhere;text-align:end}
.settings-view .source-run[data-state=paused] .source-run-state {color:var(--muted)}
.settings-view :is(.source-run-state,.source-block-summary)[data-busy=true] {display:inline-flex;align-items:center;gap:var(--space-sm)}
.settings-view .source-block-summary[data-state=pending] {margin-inline-start:auto;color:var(--ink);font:var(--weight-medium) var(--type-control)/var(--leading-control) var(--font)}
.settings-view [data-busy=true]>.update-spinner {animation:wire-update-spin .9s linear infinite}
.settings-view .source-wait {order:1;flex:1 0 100%;max-width:none;margin:-4px 0 var(--space-sm);color:var(--muted);font-size:var(--type-small);text-align:end}
.settings-view .source-wait:empty {position:absolute;width:1px;height:1px;margin:0;overflow:hidden;clip-path:inset(50%)}
.settings-view .source-records-link {margin-top:var(--space-md)}
.settings-view .source-records-link[hidden] {display:none}
@media(prefers-reduced-motion:reduce) {.settings-view [data-busy=true]>.update-spinner {animation:none}}
.settings-view .source-connect {flex:none;margin:0}
.settings-view .collection-run[hidden] {display:none}
.settings-view .collection-run>.ux-disabled-help {position:absolute;inset:0;border-radius:var(--radius-pill)}
.settings-view .source-actions {margin-top:var(--space-lg)}
.settings-view .source-actions .source-remove {margin-inline-start:auto}
.settings-view #connectionPreferences {margin-top:var(--space-lg)}
/* Where the pane has room, Schedule is one row like the status rows above: its name, then each labelled choice. */
@container settings-pane (min-width:40rem) {
 .settings-view #connectionPreferences {display:grid;grid-template-columns:auto minmax(0,1fr);align-items:center;column-gap:var(--space-xl);margin-top:var(--space-md);padding-top:var(--space-md)}
 .settings-view #connectionPreferences>* {grid-column:1/-1}
 .settings-view #connectionPreferences>#preferencesTitle {grid-column:1;grid-row:1;margin:0}
 .settings-view #connectionPreferences>#collectionPreferenceFields {grid-column:2;grid-row:1;margin:0;gap:var(--space-sm) var(--space-xl)}
 #connectionPreferences .settings-preferences .settings-field:not([hidden]) {flex-direction:row;align-items:center;gap:var(--space-sm)}
 #connectionPreferences .settings-preferences .settings-field>label {flex:none;margin:0;white-space:nowrap}
 #connectionPreferences .settings-preferences .settings-field>:is(select,.select-control) {flex:1 1 auto;min-width:0}
}
.source-change-dialog {width:min(560px,calc(100% - 32px))}
#settingsMessage:not([hidden]) {animation:settings-outcome-in .22s ease-out}
@keyframes settings-outcome-in {from {opacity:0;transform:translateY(-4px)}}
@media (prefers-reduced-motion:reduce) {.settings-view .source-block {transition:none} #settingsMessage:not([hidden]) {animation:none}}
@media (forced-colors:active) {.settings-view .source-block {border-color:CanvasText}}
.source-block-heading {display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:4px 16px}
.settings-view .source-block-title {flex:0 1 auto;min-width:0;margin:0;font-size:var(--type-section)}
.settings-view .source-toggle {display:inline-flex;align-items:center;gap:8px;min-height:44px;margin-inline-start:-4px;padding:0 8px 0 4px;border:0;border-radius:var(--radius-small);background:none;color:var(--ink);font:var(--weight-medium) var(--type-section)/var(--leading-section) var(--font);text-align:start;white-space:nowrap;width:auto;max-width:100%;cursor:pointer}
.settings-view .source-toggle::before {display:none}
.settings-view .source-block-heading .source-toggle {padding-block:0}
.settings-view .source-toggle:focus-visible {outline:2px solid var(--focus);outline-offset:2px}
.source-toggle-chevron {display:inline-flex;padding:2px;border-radius:6px;color:var(--muted)}
.source-toggle:hover .source-toggle-chevron {background:var(--hover);color:var(--ink)}
.source-toggle:active .source-toggle-chevron {background:var(--accent-pressed)}
.source-toggle[aria-expanded=false] .source-toggle-chevron svg {transform:rotate(-90deg)}
.source-toggle-name {display:inline-flex;align-items:center;gap:10px}
.settings-view #sourceFoldControls[hidden]~.source-upcoming {display:none}
.settings-view .source-upcoming .source-block-title {padding-inline-start:calc(var(--pill-inset) + var(--icon-size-small) + var(--pill-gap));font:var(--weight-medium) var(--type-section)/var(--leading-section) var(--font);color:var(--ink)}
.source-upcoming svg {flex:none;width:var(--icon-size);height:var(--icon-size)}
.settings-view .source-block-summary {margin:0;color:var(--muted);font-size:var(--type-small)}
.settings-view .source-upcoming .source-block-summary {margin-inline-start:auto}
.source-block-body[hidden] {display:none}
.settings-view .source-path-fields {grid-template-columns:minmax(0,1fr);gap:var(--space-md);margin-top:var(--space-sm)}
.settings-view #sourcePathsHelp {margin:var(--space-sm) 0 0;max-width:none;color:var(--muted)}
.source-records {margin-top:var(--space-lg);padding:var(--space-lg);border-radius:var(--radius-small);background:var(--canvas)}
.source-records-heading {display:flex;align-items:center;justify-content:space-between;gap:16px}
.source-records-title {display:flex;flex-wrap:wrap;align-items:baseline;gap:4px 12px}
.source-records-title h4 {font-size:var(--type-reading)}
.source-records-state {font-size:var(--type-small);color:var(--muted)}
.source-records-state[data-state=on] {color:var(--ink)}
.source-records-state[data-state=changed] {color:var(--ink);font-weight:var(--weight-medium)}
.source-records-state[data-state=attention] {color:var(--warning)}
.settings-section .source-cost-note {display:flex;align-items:flex-start;gap:8px;margin:var(--space-sm) 0 0;max-width:none;padding:8px 12px;border-inline-start:3px solid var(--accent);border-radius:var(--radius-small);background:color-mix(in srgb,var(--accent) 12%,var(--accent-soft));color:var(--ink);font-size:var(--type-body);line-height:var(--leading-ui)}
.source-cost-note>.wire-icon {flex:none;width:1.125rem;height:1.125rem;margin-block-start:.125rem;color:var(--accent)}
.source-cost-note strong {display:block;font-weight:var(--weight-strong)}
.source-records-facts {display:grid;grid-template-columns:minmax(0,max-content) minmax(0,1fr);gap:4px 20px;margin:var(--space-md) 0 0;font-size:var(--type-small)}
.source-records-facts dt {color:var(--muted);overflow-wrap:anywhere}
#sourceUsageRecordsFile {white-space:break-spaces}
.source-records-facts dd {margin:0;overflow-wrap:anywhere}
.source-records-count {display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px 16px;margin-top:var(--space-md);padding-top:var(--space-md);border-top:1px solid var(--rule)}
.source-records-count h4 {font-size:var(--type-body)}
.settings-view .source-records-count .settings-help {margin-top:2px}
.source-commit {margin-top:var(--space-lg);padding:var(--space-lg);border:1px solid var(--rule);border-radius:var(--radius-small);background:var(--paper)}
.source-commit[data-risk=widen] {border-color:var(--disclosure-risk);background:color-mix(in srgb,var(--disclosure-risk) 7%,var(--paper))}
.settings-view .source-commit>h3 {margin:0;font-size:var(--type-reading);font-weight:var(--weight-strong)}
.source-commit[data-risk=widen]>h3 {color:var(--disclosure-risk)}
.source-impact {list-style:none;display:grid;gap:var(--space-md);margin:var(--space-md) 0 0;padding:0}
.source-impact li {display:grid;grid-template-columns:20px minmax(0,1fr);gap:10px;align-items:start;font-size:var(--type-body);line-height:1.5;overflow-wrap:anywhere}
.source-impact li>svg {margin-top:1px;color:var(--muted)}
.source-impact li[data-risk=widen]>svg,.source-impact li[data-risk=widen] .source-impact-tag {color:var(--disclosure-risk)}
.source-impact li strong {font-weight:var(--weight-medium)}
.source-impact-tag,.source-impact-change {color:var(--muted)}
.source-impact-change {overflow-wrap:anywhere}
.source-impact-change>span {color:var(--ink)}
.settings-view .source-commit #sourceChangeImpact {margin:var(--space-md) 0 0}
.settings-view .source-commit .settings-actions {margin-top:var(--space-lg)}
.settings-view #connectCollection[data-risk=widen] {--pill-ink:var(--disclosure-risk);--pill-border:var(--disclosure-risk);--pill-hover-border:var(--disclosure-risk);--pill-fill:color-mix(in srgb,var(--disclosure-risk) 7%,var(--paper));--pill-hover:color-mix(in srgb,var(--disclosure-risk) 12%,var(--paper));--pill-pressed:color-mix(in srgb,var(--disclosure-risk) 16%,var(--paper));color:var(--disclosure-risk)}
@media (prefers-reduced-motion:no-preference) {.source-toggle-chevron svg {transition:transform .15s cubic-bezier(.2,.8,.2,1)}}
.settings-view #settingsStatusLink {margin:0}
.collection-state-actions {display:flex;flex-wrap:wrap;align-items:center;justify-content:flex-end;gap:4px 8px;justify-self:end}
.collection-state-actions .button-link {gap:6px}
.settings-evidence-guide {margin-block:var(--space-lg)}
.settings-evidence-guide .settings-advanced {margin:0}
.settings-evidence-guide h3 {margin-bottom:var(--space-sm)}
.settings-view .settings-group>.settings-task-row {padding:0;border:0;margin:0}
.settings-view .settings-group>.settings-task-row h3 {margin:0}
.settings-group>.collection-status-actions {margin-top:8px}
.settings-reply-row {padding-block:0 20px;margin:0}
.settings-reply-fallback {font-size:var(--type-reading);line-height:var(--leading-ui);font-weight:var(--weight-strong)}
.settings-reply-row:has(.settings-choice-row)>.settings-reply-fallback {display:none}
.settings-view #assessmentSetup {min-width:0}
.settings-view #assessmentSetup .settings-choice-row {display:grid;grid-template-columns:minmax(0,1fr) 44px;align-items:start;gap:8px 24px}
.settings-view #assessmentSetup .settings-row-copy h3 {display:flex;align-items:center;min-height:44px}
.settings-view #assessmentSetup .settings-row-copy h3 label {cursor:pointer}
.settings-view #assessmentSetup .settings-reply-help {margin-top:0}
.settings-view #assessmentSetup .assessment-applied {font-weight:var(--weight-regular);color:var(--muted)}
.settings-view #assessmentSetup .assessment-control-actions {justify-content:flex-start;margin:12px 0 0}
.settings-view #assessmentSetup .assessment-control-actions:not(:has(>button:not([hidden]))) {display:none}
.settings-view #assessmentSetup .assessment-capture-details {margin-block:8px;padding:12px 0;border-block:1px solid var(--rule);color:var(--muted)}
.settings-view #assessmentSetup .settings-help {margin-top:0}
.settings-view #assessmentSetup>section>p {max-width:70ch}
@media(forced-colors:active) {
 .settings-view :is(button,a.button-link):not(.icon-only,.select-trigger,.theme-trigger,.ux-help,.ux-copy):focus-visible::before,
 .settings-view .ux-disabled-help:focus-visible>button:not(.icon-only,.select-trigger,.theme-trigger,.ux-help,.ux-copy)::before {outline-color:Highlight}
}
.settings-view .settings-automatic-row {display:grid;grid-template-columns:minmax(0,1fr);gap:12px;padding:0;margin:0;border:0}
.settings-view .settings-automatic-row>h3,.settings-view .settings-automatic-row>p {margin:0}
.settings-view .settings-automatic-actions {display:flex;flex-wrap:wrap;align-items:start;gap:8px;min-width:0}
.settings-view .settings-automatic-row[data-scoring-state=paused]>p {border-inline-start:3px solid var(--warning);padding-inline-start:12px}
.settings-content :is(p,.notice,.settings-advanced)>a:not(.button-link) {text-decoration:underline;text-underline-offset:3px}
.settings-content .settings-advanced>a:not(.button-link) {display:inline-flex;align-items:center;min-height:44px;max-width:100%;overflow-wrap:anywhere}
#settingsGeneralBack {margin-bottom:var(--space-sm)}
#settingsGeneralBack>.wire-icon {width:1rem;height:1rem}
.settings-view .app-version-card + .settings-task-row {border-top:0;border-bottom:1px solid var(--rule)}
.general-appearance {padding-block:1.25rem .85rem}
.settings-view .general-appearance h3,.settings-preference-link strong {margin:0;font-size:var(--type-reading);font-weight:var(--weight-strong)}
.settings-view .settings-content a.settings-preference-link {display:flex;align-items:center;flex-wrap:wrap;gap:.65rem 1rem;width:100%;min-height:44px;
 padding:.65rem 0;text-decoration:none;color:var(--ink);border-radius:var(--settings-nav-radius)}
.general-appearance .palette-scene {width:min(7.5rem,100%);min-height:3.8rem;box-sizing:border-box;border:1px solid var(--rule);border-radius:var(--radius-small)}
.general-appearance .palette-rail::before {content:"";display:block;margin:.45rem .18rem;width:60%;height:2px;background:var(--control);box-shadow:0 .36rem var(--control),0 .72rem var(--control)}
.general-appearance .palette-sheet {align-content:center}
.general-palette-summary {display:grid;gap:.3rem;min-width:0}
#generalThemeValue {display:flex;align-items:baseline;flex-wrap:wrap;gap:0 .5rem}
.settings-preference-link strong,#generalMode,#generalTimeValue {display:block}
#generalMode,#generalTimeValue {color:var(--muted);font-size:var(--type-small)}
.settings-preference-link>.preference-destination {display:inline-flex;align-items:center;gap:var(--space-xs);margin-inline-start:auto;
 padding:.25em .5em;border-radius:var(--radius-small);font-size:var(--type-control);line-height:var(--leading-control);color:var(--ink)}
.preference-destination .wire-icon {display:block;flex:none;width:1rem;height:1rem}
.settings-preference-link:hover>.preference-destination {background:var(--hover)}
.settings-preference-link:active>.preference-destination {background:var(--pill-pressed)}
.settings-preference-link:focus-visible {outline:2px solid var(--focus);outline-offset:2px}
#generalThemeAction {border:1px solid var(--control);padding:.35em var(--pill-inset);border-radius:var(--radius-control);font-weight:var(--pill-weight)}
@container settings-pane (max-width:23rem) {
 .settings-preference-link>.preference-destination {margin-inline-start:0}
 #general-themes {display:grid;grid-template-columns:auto minmax(0,1fr)}
 #general-themes .palette-scene {width:min(7.5rem,26cqi);min-height:0;aspect-ratio:2;grid-template-columns:20% minmax(0,1fr);padding:4px;gap:3px}
 #general-themes .palette-rail::before {margin:4px 1px;box-shadow:0 4px var(--control),0 8px var(--control)}
 #general-themes .palette-sheet {padding:3px;gap:4px}
 #generalThemeAction {grid-column:1/-1;justify-self:start}
}
.settings-view .settings-advanced {margin-top:0}
.settings-view .settings-advanced>summary {padding-block:12px;cursor:pointer}
.settings-view .settings-advanced[open] {padding-bottom:12px}
.settings-view .settings-advanced>summary {color:var(--ink);font-weight:var(--weight-medium)}
.settings-view .settings-advanced>p {margin:0 0 8px;color:var(--muted)}
.settings-view [data-settings-section=troubleshooting]>.settings-group {padding-top:0;border:0}
.settings-view [data-settings-section=themes]>.settings-theme-row,.settings-view [data-settings-section=regional]>.settings-display-field {padding-top:0;border:0}
.settings-view .settings-theme-row {align-items:center}
.settings-view .settings-theme-row .theme-trigger {border-radius:var(--radius-pill)}
.settings-view .settings-section>:nth-last-child(1 of :not([hidden])):not(.settings-preference-link) {padding-bottom:0}
.display-time-field p {overflow-wrap:anywhere}
.permission-boundary {margin-top:20px!important;padding-top:16px;border-top:1px solid var(--rule)}
#unapprovedConnection>.ux-disabled-help {margin-top:16px}
.collection-status-details {margin-block:16px}
.collection-notice {display:flex;flex-wrap:wrap;align-items:center;gap:4px 16px;margin-bottom:20px;color:var(--muted)}
.collection-notice p {display:flex;align-items:flex-start;gap:8px;font-size:var(--type-body);line-height:1.5}
.collection-notice p>.wire-icon {width:20px;height:20px;flex:none}
.collection-notice:not([data-severity=error]) p>.wire-icon {display:none}
.collection-notice a {min-height:44px;align-content:center}
.collection-notice[data-severity=error] {color:var(--danger)}
/* A sentence and its inline action share one text baseline, on one line or wrapped. */
.settings-draft-notice {display:flex;flex-wrap:wrap;align-items:baseline;gap:0 var(--space-lg);margin-bottom:var(--space-lg)}
body .notice.settings-draft-notice>* {margin-block:0}
.settings-draft-notice a {min-height:44px;align-content:center}
@container settings (max-width:52rem) {
 .settings-view .settings-section>h2,.settings-view .settings-section-heading h2 {font-size:1.375rem;line-height:var(--leading-heading)}
 .settings-paths {grid-template-columns:minmax(0,1fr);gap:4px}
 .settings-paths dd {margin-bottom:12px}
}
@container settings-pane (max-width:34rem) {
 .settings-view #assessmentSetup .settings-row-copy {display:contents}
 .settings-view #assessmentSetup .settings-row-copy h3 {grid-column:1;grid-row:1}
 .settings-view #assessmentSetup .settings-reply-help {grid-column:1/-1;grid-row:2}
 .settings-view #assessmentSetup .settings-switch {grid-column:2;grid-row:1}
 .settings-view :is(.settings-display-field,.settings-task-row) {grid-template-columns:minmax(0,1fr);gap:12px}
 .collection-state-actions {justify-self:start;justify-content:flex-start;flex-direction:row-reverse}
 .settings-view .source-toggle {white-space:normal}
 .source-records-facts {grid-template-columns:minmax(0,1fr);gap:0}
 .source-records-facts dd {margin-bottom:8px}
 .settings-view .settings-preferences {grid-template-columns:minmax(0,1fr)}
 .settings-view .settings-task-row>:is(button,.button-link,.ux-disabled-help),.settings-display-field>.select-control {justify-self:start}
 .settings-display-field>.select-control {width:100%}
 .settings-view .fresh-activity {grid-template-columns:minmax(0,1fr)}
 .settings-view .fresh-activity>h3 {grid-row:1;min-height:0;margin-bottom:6px}
 .settings-view .settings-refresh-context {grid-column:1;grid-row:2;margin-bottom:8px}
 .settings-view .fresh-controls>:is(#checkActivity,.ux-disabled-help) {grid-column:1;grid-row:3;justify-self:start}
 .settings-view .fresh-result {grid-column:1;grid-row:4;margin-top:12px}
 .settings-view .settings-refresh-actions {grid-column:1;grid-row:3;justify-content:flex-start}
 .settings-view :is(.settings-actions,.assessment-control-actions) {justify-content:flex-start}
}
@media(max-width:699px) {
 .settings-section {padding:20px 16px}
 #workspace:has(>#settingsView:not([hidden]))>.page-heading #pageTitle {font-size:var(--type-title);line-height:var(--leading-heading)}
 .settings-view .settings-section {padding:0}
 .settings-content {padding:20px 16px}
 .settings-section-heading {flex-direction:column;gap:8px}
 .settings-preferences {grid-template-columns:minmax(0,1fr)}
 .settings-paths,.settings-diagnostics {grid-template-columns:minmax(0,1fr);gap:4px}
 .settings-paths dd,.settings-diagnostics dd {margin-bottom:12px}
}
`;
