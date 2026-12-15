const optionRow = ".report-options-popover :is(.scope-choice,.prompt-choice,.format-choices label)";

export const reportJourneyStyles = `
#workspace:has(>#reportsView:not([hidden])){--report-content-width:var(--task-content-width)}
#workspace:has(>#reportsView:not([hidden]) #reportCreatePanel:not([hidden]) #reportStage3:not([hidden]) #reportReviewBody:not([hidden])){--report-content-width:86.5rem}
body:has(#workspace:not([hidden])>#reportsView:not([hidden])>#savedReportReader:not([hidden]))>main{display:flex;flex-direction:column;min-height:calc(100dvh - var(--app-header-height,76px));padding-block:18px 20px}
#workspace:has(>#reportsView:not([hidden]) #savedReportReader:not([hidden])){--report-content-width:none;display:flex;flex-direction:column;flex:1;min-height:0}
#workspace:has(>#reportsView:not([hidden]) #savedReportReader:not([hidden]))>#breadcrumbs{display:none}
#workspace:has(>#reportsView:not([hidden]) #savedReportReader:not([hidden]))>.page-heading{display:none}
#savedReportReader #pageTitle{font-size:1.75rem;line-height:1.2;font-weight:600;letter-spacing:-.02em;margin:0;overflow-wrap:anywhere}
#reportsView:not([hidden]):has(>#savedReportReader:not([hidden])){display:flex;flex-direction:column;flex:1;min-height:0}
#workspace:has(>#reportsView:not([hidden]))>:is(.page-heading,#reportsView,#coverage){width:100%;max-width:var(--report-content-width)}
#workspace:has(>#reportsView:not([hidden]) #savedReportsPanel:not([hidden]))>.page-heading{margin-bottom:16px}
#workspace:has(>#reportsView:not([hidden]) #savedReportsPanel:not([hidden]))>#breadcrumbs{display:none}
.report-task-nav{display:flex;flex-wrap:wrap;gap:8px;margin:0;max-width:100%}
.report-task-nav[hidden]{display:none!important}
.report-task-nav>a{min-height:44px;align-content:center;white-space:normal}
.report-task-nav>a[aria-current=page]{--pill-fill:var(--accent-soft);--pill-border:var(--accent);color:var(--accent);font-weight:var(--weight-strong)}
#reportCreatePanel[hidden],#savedReportsPanel[hidden]{display:none!important}
#reportsView #savedReportsPanel #bundles{margin-top:0;padding:20px;border:1px solid var(--surface-edge);border-radius:var(--radius);background:var(--paper)}
#savedReportReader{display:flex;flex-direction:column;flex:1;min-width:0;min-height:0;width:100%}
#savedReportReader[hidden]{display:none!important}
.saved-reader-heading{flex:none;min-width:0;padding-bottom:18px}
.saved-reader-heading>button{display:inline-flex;align-items:center;gap:8px;min-height:30px;padding:0 0 4px;font-size:var(--type-control);color:var(--muted)}
.saved-reader-identity{display:flex;align-items:start;gap:24px;margin-top:8px}
.saved-reader-title{flex:1;min-width:0}
.saved-reader-meta{margin:10px 0 0;font-size:var(--type-control);color:var(--muted)}
.saved-reader-meta>div{display:flex;flex-wrap:wrap;gap:8px}.saved-reader-meta :is(dt,dd){margin:0;font:inherit}
.saved-reader-body{display:flex;flex-direction:column;flex:1;min-width:0;min-height:0}
.saved-reader-actions:empty{display:none}
.saved-reader-actions{display:flex;flex-wrap:wrap;align-items:center;justify-content:flex-end;gap:8px;min-width:0;max-width:100%;flex:none}
.saved-reader-actions button{display:inline-flex;align-items:center;justify-content:center;gap:8px;min-height:38px;white-space:normal}
.saved-sharing-action{color:var(--muted);font-size:var(--type-control)}
.saved-file-notice{max-width:520px;width:calc(100% - 32px)}
.saved-file-notice .dialog-head{position:static;align-items:start;border:0;padding-bottom:0}
.saved-file-notice .dialog-head h2{font-size:1.5rem;line-height:1.25;font-weight:600}
.saved-file-notice .dialog-head button{padding:0;min-width:32px;min-height:32px}
.saved-file-notice .dialog-body{font-size:var(--type-body);line-height:1.6}
.saved-sharing-lead{font-weight:var(--weight-medium)}.saved-sharing-detail{border-top:1px solid var(--rule);padding-top:16px;color:var(--muted);font-size:var(--type-control)}
.saved-reader-loading{align-self:center;margin:auto;padding:24px;color:var(--muted)}
.saved-reader-file.saved-brief-host{display:block;overflow:auto;overscroll-behavior:contain;container-type:inline-size}
.saved-brief{min-width:0;background:var(--paper)}
.saved-brief .wire-section-nav{padding-inline:clamp(12px,3cqi,32px);margin:0;gap:0 1rem;background:var(--screen-plot)}
.brief-action>span{display:inline-grid;grid-template-columns:auto minmax(0,1fr);gap:.5em;align-items:start;line-height:1.5}
.brief-action .wire-icon{flex:none;width:1.125em;height:1.125em;margin-top:.18em}
.brief-destination>span:first-child{grid-template-columns:minmax(0,1fr) auto;align-items:center}
.brief-destination>span:first-child>.wire-icon{margin:0;width:1em;height:1em}
.brief-page{padding:clamp(16px,3cqi,32px);max-width:76rem;margin:auto;overflow-wrap:anywhere}
.brief-page h2{margin:0 0 .38em;font-size:var(--type-section-title,1.5rem);line-height:1.25;color:var(--ink)}
.brief-page h3{margin:0 0 .35em;font-size:var(--type-body);font-weight:var(--weight-medium)}
.brief-page p,.brief-reason blockquote{margin:.35em 0;line-height:var(--leading-reading);max-width:70ch;white-space:pre-wrap}
.brief-page section,.brief-page>details,.brief-page>div>details{margin-top:1.5rem}
.brief-spread{display:grid;grid-template-columns:minmax(0,1.8fr) minmax(0,1fr);gap:2rem;border-top:1px solid var(--surface-divider);margin-top:1.25rem;padding-top:1.25rem}
.brief-spread>section{margin:0;border-inline-start:1px solid var(--surface-divider);padding-inline-start:1.25rem}
.brief-spread>:only-child{grid-column:1/-1}
@container(max-width:42rem){.brief-spread{grid-template-columns:minmax(0,1fr);gap:1.25rem}.brief-spread>section{border:0;padding:0}}
.brief-page summary{cursor:pointer;min-height:44px;align-content:center;font-size:var(--type-control)}
.brief-population,.brief-meta,.brief-interpretation,.brief-operation{color:var(--muted)}
.brief-operation{overflow-wrap:anywhere}.brief-population{font-size:var(--type-body)}
.brief-reason{background:var(--canvas);padding:1rem 1.25rem;margin:1.25rem 0 .25rem;max-width:70ch;border-radius:var(--radius-small)}
.brief-reason figcaption,.brief-facts dt{font-size:var(--type-control);color:var(--muted)}
.brief-reason figcaption{display:flex;justify-content:space-between;gap:0 1rem;align-items:center;flex-wrap:wrap}
.brief-reason blockquote,.brief-copy{color:var(--ink);font-weight:400}.brief-reason blockquote{font-size:1.125rem}
#savedReportReader .brief-action{display:inline-flex;justify-content:start;text-align:left;align-items:center;min-height:44px;max-width:100%;border:0;background:none;box-shadow:none;color:var(--accent);padding:0;font:inherit}
#savedReportReader .brief-action::before{content:none}
.brief-action>span{padding:.25em .4em;border-radius:var(--radius-small)}
@media(hover:hover){.brief-action:hover>span{background:var(--hover)}}
.brief-action:active>span{background:var(--accent-pressed)}
.brief-action:focus-visible,.brief-page summary:focus-visible{outline:2px solid var(--focus);outline-offset:2px}
.brief-list{padding:0;margin:0;list-style:none}.brief-list>li+li{border-top:1px solid var(--surface-divider)}
.brief-facts{display:block;margin:.5rem 0;container-type:inline-size;max-width:68ch}
.brief-facts>div{display:grid;grid-template-columns:minmax(8rem,32%) minmax(0,1fr);align-items:baseline;gap:4px 16px;padding:.65rem 0;border-top:1px solid var(--surface-divider)}
.brief-facts :is(dt,dd){margin:0;line-height:1.5}
@container(max-width:27rem){.brief-facts>div{grid-template-columns:minmax(0,1fr)}}
.brief-print{display:none}
.brief-finding-intro{background:var(--canvas);border-radius:var(--radius-small);padding:clamp(1rem,2.5cqi,2rem)}
.brief-finding-intro h2{max-width:40ch;font-size:clamp(1.4rem,3.4cqi,2rem);text-wrap:balance}
.brief-finding-intro p{margin:.4rem 0 0}.brief-finding-intro p:first-of-type{font-size:1.12rem}
.brief-finding-spread{display:grid;grid-template-columns:1.1fr 1fr;gap:1.75rem}
.brief-finding-spread>section{min-width:0}.brief-finding-spread>section+section{border-inline-start:1px solid var(--surface-divider);padding-inline-start:1.5rem}
.brief-finding-spread .brief-facts>div{grid-template-columns:1fr 1fr;gap:.5rem}
.brief-finding-spread dd[data-tone=error]{color:var(--danger)}.brief-finding-spread dd[data-tone=completed]{color:var(--success);font-weight:var(--weight-medium)}
#savedReportReader .brief-bar-link{display:flex;align-items:stretch;flex-direction:column;width:100%;min-height:44px}
.brief-bar-link>span:first-child{align-items:center}
.brief-bar-link .brief-bar-track{display:block;background:var(--surface-divider);height:.35rem;padding:0}
.brief-bar-track i{display:block;height:100%;background:var(--muted)}.brief-bar-link:first-of-type i{background:var(--accent)}
@container(max-width:42rem){.brief-finding-spread{grid-template-columns:1fr;gap:0}.brief-finding-spread>section+section{border:0;padding:0}}
@media print{
 body:has(>.brief-print)>:not(.brief-print){display:none!important}
 body>.brief-print{display:block;color:#111;background:white;font:11pt/1.45 var(--font);margin:0;padding:0}
 .brief-print pre{font:inherit;white-space:pre-wrap}.brief-print :is(h1,h2,h3,h4){break-after:avoid}.brief-print tr{break-inside:avoid}
 .brief-print :is(td,th,p,pre){overflow-wrap:anywhere}.brief-print table{border-collapse:collapse}.brief-print :is(td,th){padding:.3em .6em}
}
.saved-reader-issue{flex-basis:100%;max-width:65ch;line-height:var(--leading-reading)}
.original-file-controls{display:flex;flex-wrap:wrap;align-items:center;gap:12px}
.original-file-choice{display:grid;gap:8px;min-width:0;flex-basis:100%}
.original-file-choice>label{font-weight:400}
.original-file-controls>.primary{flex:1}
.original-file-controls>button{min-height:44px;max-width:100%;white-space:normal}
.saved-inspector-facts{display:grid;gap:6px;margin:0 0 16px}
.saved-inspector-facts>div{display:grid;grid-template-columns:7rem minmax(0,1fr);gap:4px 12px}
.saved-inspector-facts :is(dt,dd){margin:0;font:inherit;overflow-wrap:anywhere}
.saved-inspector-facts dt{color:var(--muted)}
.saved-report-inspection h3{font-size:var(--type-body);font-weight:400;margin:0 0 8px}
.saved-report-inspection:has(.saved-original-notice){display:flex;flex-direction:column;min-height:100%}
.saved-report-inspection>button{display:block;margin-top:16px;white-space:normal}
.saved-inspector-title{font-size:var(--type-section);line-height:var(--leading-section);font-weight:var(--weight-regular);margin:0 0 20px}
#contextSidebar:has(.saved-report-inspection) .context-sidebar-header{justify-content:flex-end}
.saved-inspector-actions{display:flex;align-items:center;justify-content:flex-start;flex-wrap:wrap;gap:8px 12px}
.saved-inspector-actions button{min-height:44px;white-space:normal}
.saved-inspector-actions>:is(.original-file-controls,.saved-report-downloads){width:100%;margin:0;justify-content:flex-start}
.saved-inspector-actions>.saved-reader-issue{margin:0;color:var(--muted);font-size:var(--type-control);line-height:var(--leading-ui)}
.saved-original-notice{width:100%;font-size:var(--type-control);line-height:1.55;margin-top:auto;padding-top:24px}
.saved-original-notice h3{font:var(--weight-medium) var(--type-control)/1.5 var(--font);margin:0 0 8px}
.saved-original-notice p{margin:8px 0;color:var(--muted)}
@media(max-width:850px){.saved-reader-identity{flex-wrap:wrap;gap:12px}.saved-reader-title{flex-basis:100%}.saved-reader-actions{width:100%;justify-content:flex-end}.saved-reader-actions .saved-sharing-action{margin-right:auto}}
@media(max-width:700px){
 #savedReportReader #pageTitle{font-size:1.5rem}.saved-reader-heading{padding-bottom:8px}
 .saved-reader-heading>button{min-height:44px;padding-bottom:0}.saved-reader-identity{margin-top:4px;gap:8px}
 .saved-reader-meta{margin-top:6px}.saved-reader-actions button{min-height:44px}
 .saved-report-inspection:has(.saved-original-notice)>.saved-inspector-title{order:-2}
 .saved-report-inspection>.saved-original-notice{order:-1;margin-top:0;padding-top:0}
}
@container (max-width:24rem){.saved-inspector-facts>div{grid-template-columns:minmax(0,1fr)}}
.saved-reader-caption{margin:0;color:var(--muted);font-size:var(--type-body)}
.saved-library-heading{display:flex;flex-wrap:wrap;align-items:center;gap:12px 24px;margin-bottom:12px}
.saved-library-title{flex:1 1 12rem;min-width:0}
#savedLibraryTitle{font-size:var(--type-section);margin:0;font-weight:400}
#reportsView .report-start{display:block;padding:16px 0;margin:0;border-bottom:1px solid var(--rule)}
#reportsView .report-start #reportPreviewContext{display:grid;grid-template-columns:minmax(0,1fr) auto;width:100%;align-items:center;gap:4px 16px;margin:0;text-align:left}
#reportsView #reportPreviewContext>#pageHeadingActions{grid-column:2;grid-row:1 / 3}
#reportsView #reportPreviewContext>.report-choice-summary{grid-column:1;font-size:var(--type-body);margin:0}
.report-journey{max-width:none;margin:0 0 20px;padding:20px 24px;background:var(--paper);border:1px solid transparent;border-radius:var(--radius-small);container:report-journey / inline-size}
.report-progress-label{font-weight:var(--weight-strong);font-size:var(--type-body);margin:0 0 8px;color:var(--accent)}
.report-progress ol{list-style:none;display:flex;flex-wrap:wrap;gap:8px 20px;margin:0;padding:0}
.report-progress li{min-width:0}
.report-step{display:flex;gap:var(--pill-gap);align-items:center;justify-content:flex-start;min-height:44px;border:0;border-radius:0;background:transparent;padding:8px 0;text-align:left;white-space:normal}
.report-step:disabled{background:transparent}
.report-step>span:not(.report-step-number){min-width:0;overflow-wrap:normal}
.report-step-number{font-variant-numeric:tabular-nums;color:var(--muted)}
.report-step[data-visited=true]{color:var(--accent)}
.report-step[data-visited=true] .report-step-number{color:var(--accent)}
.report-step[aria-current=step]{color:var(--ink);box-shadow:inset 0 -2px var(--ink)}
.report-step[aria-current=step] .report-step-number{color:var(--ink)}
.report-step-hint-hidden{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
.report-step:not(:disabled):hover{background:var(--hover)}
.report-stage{margin-top:20px;min-width:0}
#reportStage2{container:report-journey / inline-size;margin:0}
#reportStage2 .report-options{margin:12px 0 0;padding:0;border:0;gap:20px}
#contextSidebarFooter>.report-stage-actions{margin:0;padding:0;border:0}
.report-stage>h2{font-size:var(--type-dialog);line-height:var(--leading-dialog);margin:0 0 20px;text-wrap:balance;scroll-margin-top:calc(var(--app-header-height,80px) + 16px)}
.report-entry-context,.report-scope-gap{max-width:72ch;line-height:var(--leading-reading)}
.report-choice-summary{margin:4px 0 0;color:var(--muted);font-size:1rem}
.report-entry-context{margin:12px 0 0;color:var(--muted);font-size:var(--type-body)}
.report-entry-name{display:block;color:var(--ink);margin-bottom:var(--space-xs)}
.report-metadata{display:flex;flex-wrap:wrap;align-items:baseline;gap:var(--space-xs) var(--space-lg)}
.report-metadata>span{min-width:0;max-width:100%;overflow-wrap:anywhere}
.report-stage-actions{display:flex;flex-wrap:wrap;align-items:center;gap:8px 12px;margin:20px 0 0;border-top:1px solid var(--rule);padding-top:12px}
.report-stage-actions button,.report-downloads button{min-height:44px;max-width:100%;height:auto;white-space:normal;overflow-wrap:anywhere}
.report-stage-actions>.report-scope-gap{flex-basis:100%;max-width:none;margin:0 0 4px;color:var(--muted)}
.report-stage-actions>:last-child{margin-inline-start:auto}
.report-next-actions{display:flex;flex-wrap:wrap;align-items:center;gap:12px;min-width:0;max-width:100%}
.report-stage .export-scope{margin:0;min-width:0}
.report-scope-layout{display:block;min-width:0}
.report-period-scope{min-width:0}
.report-period-ranges{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px 24px}
.report-period-ranges h3{margin:0 0 4px;font:inherit;color:var(--muted)}
.report-period-ranges p{margin:0;overflow-wrap:anywhere}
.report-period-authors{margin:12px 0 4px;overflow-wrap:anywhere}
.report-period-scope>.context-help-note{margin:0 0 8px}
.report-period-scope>button{min-height:44px;max-width:100%;white-space:normal}
#reportStepTitle1{font-size:var(--type-body);line-height:var(--leading-ui);font-weight:400;margin:0 0 8px}
.report-journey .export-scope legend{font-size:var(--type-body);line-height:var(--leading-ui);margin-bottom:8px}
.report-journey .report-author-choice{margin:0;gap:8px}
.report-journey .report-author-choice>.scope-summary{margin:0;font-weight:400;max-width:38ch}
.report-journey .report-author-choice>.context-help-note{margin:0}
#reportStage1 .scope-choices{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px 16px;align-items:start}
#reportStage1 .scope-choice{max-width:none;min-height:44px;margin:0;padding:8px 0;border:0;background:transparent}
#reportStage1 .scope-choice:has(input:checked){background:transparent;box-shadow:none}
#reportStage1 .scope-choice :is(strong,small){font:inherit}
#reportStage1 .scope-choice:has(input:focus-visible){outline:2px solid var(--focus);outline-offset:3px}
.report-stage .scope-choice-help{max-width:65ch;margin:8px 0 0;font-size:var(--type-body);line-height:var(--leading-reading)}
.report-picker-tools{display:flex;flex-wrap:wrap;align-items:start;gap:12px 16px;margin-bottom:8px}
.report-picker-tools>.scoped-search{display:grid;gap:4px;align-content:start;flex:1 1 18rem;max-width:32rem;min-width:0;margin:0}
.report-journey .report-picker-tools>.report-author-choice{gap:4px;flex:0 1 auto;max-width:100%;min-width:0}
#reportRequests .report-picker-tools :is(.scoped-search,.report-author-choice)>label{margin:0;font-weight:400}
.report-author-control{display:flex;align-items:center;gap:8px;min-width:0;max-width:100%}
.report-author-control>svg{width:20px;height:20px;flex:none}
.report-author-control>.select-control{min-width:0;flex:0 1 auto}
.report-picker-tools .report-author-choice>label{font-weight:400}
.report-activity-actions{position:sticky;bottom:0;z-index:2;align-items:center;background:var(--paper);margin:12px 0 0;padding:12px 0}
.report-activity-summary{flex:1 1 16rem;min-width:0;max-width:72ch}
.report-activity-summary>p{margin:0}
.report-activity-summary>.context-help-note{margin-top:4px}
.report-activity-summary>.context-help-note:empty,#reportSelectionActions:empty{display:none}
.report-activity-actions>.report-next-actions{flex:0 1 auto}
.report-activity-actions .report-next-actions button,.report-activity-actions .report-next-actions>.ux-disabled-help{flex-basis:auto}
.report-stage #promptOptions{grid-auto-rows:auto}
.report-title-field{display:grid;gap:4px;margin:0 0 16px;min-width:0}
.report-title-field>label{font-weight:400}
.report-title-field>input{width:100%;min-width:0;min-height:44px}
.report-title-field>p{margin:0}
#reportStage2 .prompt-choice{min-height:44px;padding:8px 0;border:0;background:transparent}
#reportStage2 .prompt-choice:has(input:checked){background:transparent;box-shadow:none}
#reportStage2 .prompt-choice strong{font-weight:400}
#reportStage2 .format-choices{grid-template-columns:repeat(2,minmax(0,1fr));align-items:start;gap:0 16px}
#reportStage2 .format-choices label{justify-content:flex-start;padding:8px 0;border:0;background:transparent;font-weight:400;border-radius:0}
#reportStage2 .format-choices label:has(input:checked){color:var(--ink);background:transparent;font-weight:400}
#reportStage2 .format-choices label::before{content:none}
#reportStage2 .report-options legend{font-size:var(--type-body);font-weight:400;margin-bottom:4px}
.report-stage #promptOptions .prompt-choice:has(input:not(:checked))>span>span{display:none}
.report-stage .report-options{margin:24px 0 16px;padding-top:20px;border-top:1px solid var(--rule);gap:24px}
.report-stage .report-options>fieldset{min-width:0}
.report-stage .report-options>.report-privacy-note{grid-column:1 / -1;margin:0;max-width:65ch}
.report-journey #reportTimeContext{font-size:var(--type-body);line-height:var(--leading-ui)}
#reportsView :is(.detail-disclosure,.supporting){margin-top:12px;margin-bottom:0}
#reportsView :is(.detail-disclosure,.supporting)>summary,#reportsView:not([hidden])~#coverage>summary{font:var(--weight-medium) var(--type-body)/var(--leading-ui) var(--font);min-height:44px;padding:12px 0;overflow-wrap:anywhere}
#reportsView .report-stage>.detail-disclosure,#reportsView .report-stage>.supporting{margin-top:8px}
#reportsView #bundles,#reportsView:not([hidden])~#coverage{max-width:none;margin-top:16px}
.report-journey .report-snapshot-details{margin:0 0 12px}
.report-snapshot-details>p{margin:8px 0;font-size:var(--type-body);line-height:var(--leading-reading);font-weight:var(--weight-regular)}
.report-privacy-note{line-height:var(--leading-reading);margin:12px 0 16px}
.report-journey .report-document{padding:0;border:0;border-radius:0;background:transparent}
.report-document>h3{font-size:var(--type-section);line-height:var(--leading-section)}
.report-document>.muted{margin:4px 0 12px;font-size:var(--type-body)}
.report-journey .report-review-body,.report-journey .report-save-body{min-width:0}
.report-journey .report-frame{width:100%;min-height:0;max-height:none;border:1px solid var(--rule);border-radius:var(--radius-small);background:#fff}
.report-copy-inspection>.prompt-comparisons{margin-top:20px}
.report-journey .prompt-comparison,.report-journey .prompt-pair>*{min-width:0}
.report-journey pre,.report-journey textarea{max-width:100%;overflow-wrap:anywhere}
.report-journey .ux-code-toolbar>.ux-copy{width:44px;height:44px;min-width:44px;min-height:44px}
.report-journey .report-confirmation,.report-journey .report-time-context{overflow-wrap:anywhere}
.report-review-body>.attestation{margin:16px 0 12px;line-height:var(--leading-reading)}
.report-review-body>p[role=status]:empty{display:none}
.report-save-summary{display:grid;gap:12px;margin:0 0 16px}
.report-save-summary>div{display:grid;grid-template-columns:8rem minmax(0,1fr);gap:8px 16px}
.report-save-summary dt{color:var(--muted);font:inherit}
.report-save-summary dd{margin:0;overflow-wrap:anywhere;font-weight:400}
.report-save-boundary{margin:16px 0 8px}
.report-save-body>p[role=status]{font-size:var(--type-body);line-height:var(--leading-reading)}
.report-journey-error{scroll-margin-top:120px}
.report-save-success{font-weight:600;color:var(--success);margin-bottom:12px}
.report-saved-id,.report-saved-location{overflow-wrap:anywhere;color:var(--muted)}
#bundleList .saved-report>summary{min-height:44px}
.saved-library-context{margin:4px 0 0}
.saved-library-context>p{margin:0;color:var(--muted)}
#savedLibraryManagement{margin:0;min-width:0}
#savedLibraryManagement>summary{min-height:44px;padding:12px 0;font:var(--weight-medium) var(--type-body)/var(--leading-ui) var(--font);color:var(--muted);cursor:pointer;overflow-wrap:anywhere}
.saved-library-management-body{max-width:65ch;padding-bottom:12px;font-size:var(--type-body);line-height:var(--leading-reading);overflow-wrap:anywhere}
.saved-library-management-body>p{margin:0 0 8px}
#savedLibraryManagement{border-top:1px solid var(--rule)}
.saved-library-management-body>button{max-width:100%;white-space:normal}
.saved-library-tools{display:flex;flex:0 1 auto;flex-wrap:wrap;align-items:center;gap:8px 12px;margin:0 0 0 auto;min-width:0;max-width:100%}
.saved-library-tools>.scoped-search{flex:0 1 18rem;width:18rem;max-width:100%;min-width:0;margin:0}
.saved-library-tools>label{display:grid;gap:4px;margin:0;min-width:0;max-width:100%}
.saved-library-tools>.select-control{align-self:center}
.saved-library-tools .select-trigger{min-height:var(--task-field-height)}
#savedReportSearchCount{margin:4px 0 0}
#savedReportSearchCount:empty{display:none}
#bundleList .list-pager{margin:8px 0;gap:8px;align-items:center}
#bundleList .list-pager:not(:has(button)){display:none}
.library-page-jump{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin:0 0 0 auto;font-size:var(--type-control);line-height:var(--leading-control)}
.library-page-jump label{display:flex;align-items:center;gap:8px;margin:0;font-weight:var(--weight-regular)}
.saved-library-row{display:grid;grid-template-columns:minmax(0,1fr) 15rem 5rem;column-gap:20px;min-width:0;align-items:start;border-bottom:1px solid var(--surface-divider);padding:4px 0}
#bundleList .saved-library-row>.saved-report{min-width:0;margin:0}
#bundleList .saved-report-summary{grid-column:1 / 3;display:grid;grid-template-columns:subgrid;align-items:start;padding:12px 0;margin-inline-start:-3px;border:0;border-inline-start:3px solid transparent;text-align:left;white-space:normal;min-height:44px;height:auto;font-weight:400;border-radius:0;background:transparent;-webkit-tap-highlight-color:transparent}
.saved-report-summary::before{display:none}
#bundleList .saved-report-summary:is(:hover,:focus-visible){background:var(--hover);color:var(--ink)}
#bundleList .saved-report-summary:active{background:var(--pill-pressed)}
#bundleList .saved-library-row[data-detail-active] .saved-report-summary{border-inline-start-color:var(--accent)}
#bundles{container:saved-library / inline-size}
@container saved-library (max-width:40rem){
 .saved-library-row{grid-template-columns:minmax(0,1fr) auto;gap:12px}
 #bundleList .saved-report-summary{grid-column:1;grid-template-columns:minmax(0,1fr);gap:8px}
 .saved-library-row>.saved-report-no-html{max-width:7em}
}
@container saved-library (max-width:24rem){
 .saved-library-row{grid-template-columns:minmax(0,1fr);gap:0}
 .saved-library-row>button:not(.saved-report-summary){justify-self:start;margin:0 0 4px}
 .saved-library-row>.saved-report-no-html{padding:0 0 12px;max-width:none}
}
.saved-report-summary::-webkit-details-marker{display:none}
.saved-report-identity{min-width:0;overflow-wrap:anywhere}
.saved-report-name{font-size:1rem;font-weight:500;line-height:1.5}
.saved-report-formats{display:flex;align-items:center;flex-wrap:wrap;gap:6px;min-width:0}
.report-format{display:inline-block;border:1px solid var(--rule);border-radius:var(--radius-pill);padding:2px 8px;color:var(--muted);font:var(--weight-regular) var(--type-caption)/1.5 var(--font);white-space:nowrap}
.saved-file-gap{color:var(--muted);font-size:var(--type-small)}
.saved-report-manage{display:flex;align-items:center;gap:8px;padding-inline-end:3px;color:var(--accent);min-height:44px}
.saved-library-row>button:not(.saved-report-summary){min-height:44px;align-self:start;margin-block:4px}
.saved-library-row:has(>details[open])>button{align-self:start}
.saved-report-management{padding:12px 0;overflow-wrap:anywhere}
.saved-report-management>p{margin:8px 0}
.saved-report-downloads{display:flex;flex-wrap:wrap;align-items:end;gap:8px;max-width:100%}
.report-downloads.saved-report-downloads{align-items:end}
.saved-file-choice{display:grid;gap:4px;flex:0 1 auto;min-width:0;max-width:100%;margin:0}
.saved-file-choice select{width:100%;min-width:0;min-height:44px}
.saved-report-downloads>button{min-height:44px;max-width:100%;white-space:normal}
.saved-report-no-html{align-self:start;padding-top:12px;color:var(--muted);overflow-wrap:anywhere}
@media(max-width:850px){
 #bundleList .saved-report>summary{grid-template-columns:minmax(0,1fr) auto;gap:4px 12px}
 .saved-report-identity{grid-column:1}
 .saved-report-manage{grid-column:2;grid-row:1 / 3}
}
@media(max-width:500px){
 #bundleList .saved-report>summary{grid-template-columns:minmax(0,1fr)}
 .saved-report-manage{grid-column:1;grid-row:auto}
 .library-page-jump{margin-inline-start:0}
}
.report-downloads{display:flex;flex-wrap:wrap;gap:12px;margin:20px 0 28px}
.report-journey [hidden]{display:none!important}
#reportCreatePanel .report-step{border-radius:0}
#reportsView .report-stage-actions .report-start,#reportsView .report-stage-actions #reportPreviewContext{display:contents}
.report-content-context{display:flex;flex-wrap:wrap;align-items:baseline;gap:var(--space-sm) var(--space-lg);margin:0 0 16px;color:var(--muted);font-size:var(--type-body)}
.report-content-context>span{min-width:0;max-width:100%;overflow-wrap:anywhere}
.report-content-context #previewSelectionSummary{margin:0;font-weight:400}
.report-content-scope{color:var(--ink)}
#reportCreatePanel .report-request-page{max-height:none;overflow:visible}
.report-entry .request-link::before{background:transparent!important;border:0!important}
.report-saved-actions{display:flex;align-items:center;flex-wrap:wrap;gap:8px 16px;margin:16px 0}
.report-downloads{align-items:center;gap:8px;margin:12px 0 20px}
.report-download-label{font-size:var(--type-body);font-weight:600;color:var(--muted);margin-right:4px}
.report-inspection-tabs{position:sticky;top:var(--app-header-height,80px);z-index:2;display:flex;align-items:center;justify-content:space-between;gap:8px 16px;flex-wrap:wrap;padding:8px 0;background:var(--paper)}
.report-inspection-choices{display:flex;flex-wrap:wrap;gap:8px 16px}
.report-inspection-tabs button{min-height:44px;white-space:normal;border:0;border-radius:0;padding:8px 4px;background:transparent}
.report-inspection-tabs [aria-selected=true]{box-shadow:inset 0 -2px var(--ink);color:var(--ink);font-weight:400}
.report-inspection-tabs [role=tab]::before{content:none}
body:has(#reportsView.report-file-stage:not([hidden]))>main{display:flex;flex-direction:column;height:calc(100dvh - var(--app-header-height,76px));padding-block:18px 20px;min-height:0}
#workspace:has(>#reportsView.report-file-stage:not([hidden])){display:flex;flex-direction:column;flex:1;min-height:0}
#workspace:has(>#reportsView.report-file-stage:not([hidden]))>#breadcrumbs{display:none}
#workspace:has(>#reportsView.report-file-stage:not([hidden])) #pageTitle{font-size:1.75rem;line-height:1.2;font-weight:600}
#reportsView.report-file-stage:not([hidden]),#reportsView.report-file-stage :is(#reportCreatePanel,#reportStage3,#reportReviewBody):not([hidden]){display:flex;flex-direction:column;flex:1;min-height:0}
#reportsView.report-file-stage #reportFileInspection{flex:1;min-height:0}
#reportsView.report-file-stage #reportCreatePanel{padding:0;margin:0;border:0;background:transparent}
#reportsView.report-file-stage #reportStage3{margin-top:0}
#reportsView.report-file-stage :is(.report-progress,.report-entry-context,#reportStepTitle3,#reportDecision,.report-approval,.comparison-disclosure){display:none}
#reportsView.report-file-stage .report-inspection-tabs{position:static;flex:none;background:transparent;margin:0 0 12px;border-bottom:1px solid var(--surface-divider)}
#reportsView.report-file-stage .prepared-file-reader{flex:1;height:auto;min-height:200px}
#reportsView.report-file-stage .report-review-body>h3{display:none}
.report-approval{margin-top:20px;padding-top:16px;border-top:1px solid var(--rule);scroll-margin-top:calc(var(--app-header-height,80px) + 140px)}
.report-approval .attestation{margin:0;max-width:72ch;line-height:var(--leading-reading)}
.report-approval>p{margin:8px 0;font-size:var(--type-body)}
.report-scope-details{border-top:0;margin-top:20px;padding-top:0}
.report-scope-details>.scoped-search{max-width:32rem}
#reportList .report-entry{display:grid;grid-template-columns:minmax(0,1fr);align-items:start;gap:0;border:0;border-top:1px solid var(--rule);padding:0}
#reportList .report-entry:has(>.report-selection-toggle){grid-template-columns:44px minmax(0,1fr)}
#reportList .read-in-place:has(>.report-selection-toggle)>:is(.card-reading-body,.card-reading-actions){grid-column:2}
.report-selection-toggle{display:grid;place-items:start center;align-self:start;padding-top:1px;flex:none;width:44px;min-height:44px;cursor:pointer}
.report-selection-toggle>input{width:18px;height:18px;margin:0}
#reportList .report-selection-toggle{padding-top:24px}
#reportList .report-entry .request-card-open{min-width:0}
#reportList .report-entry .request-card-prompt{color:var(--ink)}
.report-entry>div{min-width:0;flex:1}
#reportList .full-text{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:4px 12px}
.report-prompt-heading{display:flex;flex-wrap:wrap;align-items:center;gap:0 12px;min-height:0;grid-column:1;grid-row:1}
.report-prompt-heading .full-text-provenance{flex:1 1 12rem;min-width:0}
#reportList .full-text-actions{grid-column:2;grid-row:1 / span 2;align-self:start;display:flex;align-items:start;gap:4px;margin:0;max-width:100%}
.report-prompt-heading .full-text-preview-label[data-prompt-actor]{border:0;padding:0;color:var(--prompt-author-ink,var(--muted));font:inherit}
#reportList .full-text>:is(.full-text-preview,.full-text-body){order:1;grid-column:1;grid-row:2;min-width:0;max-width:none;margin:0;padding:2px 0 2px 12px;border-inline-start:2px solid var(--control);border-radius:0;background:var(--paper);color:var(--ink);font:var(--weight-regular) var(--type-body)/var(--leading-reading) var(--font);font-style:normal}
#reportList .full-text:has([data-prompt-actor=user])>:is(.full-text-preview,.full-text-body){border-inline-start-color:var(--screen-prompt-user)}
#reportList .full-text:has([data-prompt-actor=agent])>:is(.full-text-preview,.full-text-body){border-inline-start-color:var(--prompt-author-agent)}
#reportList .full-text>:is(.full-text-preview-state,.full-text-availability){order:2;grid-column:1;margin:0}
#reportList .full-text-body .ux-code-block{margin:0;border:0;border-radius:0;background:transparent}
#reportList .full-text-body .ux-code-toolbar{padding:0 0 8px;background:transparent}
#reportList .full-text-body .ux-code-block>pre{margin:0;padding:0;background:transparent;font:inherit}
.report-entry-meta{display:flex;flex-wrap:wrap;gap:4px 16px;font-size:var(--type-body);line-height:var(--leading-ui);margin:8px 0 0;color:var(--muted)}
.report-entry-meta>div{display:flex;flex-wrap:wrap;align-items:baseline;gap:0 6px;min-width:0;max-width:100%}
.report-entry-meta dt{font:inherit}
.report-entry-meta dd{margin:0;min-width:0;color:var(--ink);font:inherit;overflow-wrap:anywhere}
#reportList .interaction-summary{font-size:var(--type-body)}
.report-file-inspection,.report-copy-inspection{min-width:0}
.report-journey .prompt-comparison{border:0;padding:0;background:transparent}
.report-journey .prompt-comparison>h4{font-size:var(--type-body);margin:16px 0 8px}
.report-journey .prompt-pair{display:block;max-width:80ch}
.report-copy-versions{display:flex;flex-wrap:wrap;gap:8px;margin:12px 0}
.report-copy-versions button[aria-pressed=true]{background:var(--hover);box-shadow:inset 0 -2px var(--ink)}
.report-journey .prompt-pair>[hidden],.report-read-copy[hidden]{display:none}
.report-copy-controls textarea{min-height:18rem;max-height:60dvh;line-height:var(--leading-reading)}
.report-read-copy{min-width:0;margin:12px 0}
.report-copy-label{margin:0 0 4px;font:inherit;color:var(--muted)}
.report-read-copy>pre{padding:0 0 0 12px;margin:0;border-inline-start:2px solid var(--rule);border-radius:0;background:transparent;font:var(--weight-regular) var(--type-body)/var(--leading-reading) var(--font);white-space:pre-wrap;overflow-wrap:anywhere;max-height:360px}
.report-exact-text{max-height:360px;overflow:auto}
.report-read-copy>pre:focus-visible,.report-exact-text:focus-visible{outline:2px solid var(--focus);outline-offset:2px}
.report-copy-controls{min-width:0;margin:0;padding:0;border:0}
#reportsView:is([data-report-phase=saved],[data-report-phase=unavailable]) #reportStage3>.report-stage-actions{display:none}
@container report-journey (max-width:46rem){
 .report-activity-actions{position:static}
 #reportsView .report-start #reportPreviewContext{grid-template-columns:minmax(0,1fr)}
 #reportsView #reportPreviewContext>#pageHeadingActions{grid-column:1;grid-row:auto}
 .report-options{grid-template-columns:minmax(0,1fr)}
}
@container report-journey (max-width:36rem){#reportStage1 .scope-choices{grid-template-columns:minmax(0,1fr)}}
@container report-journey (max-width:32rem){.report-period-ranges{grid-template-columns:minmax(0,1fr);gap:12px}}
@container report-journey (max-width:22rem){#reportStage2 .format-choices{grid-template-columns:minmax(0,1fr)}}
@container report-journey (max-width:32rem){
 .report-progress ol{grid-template-columns:minmax(0,1fr)}
 .format-choices{grid-template-columns:minmax(0,1fr)}
 #reportList .report-entry:has(>.report-selection-toggle){grid-template-columns:44px minmax(0,1fr)}
 #reportList .report-selection-toggle{padding-top:20px}
 #reportList .full-text{display:flex;flex-direction:column}
 #reportList .full-text-provenance{flex-basis:100%;display:flex;align-items:center;min-height:44px}
 #reportList .report-entry:has(>.report-selection-toggle) .full-text-provenance{padding-inline-start:56px}
 #reportList .full-text-actions{order:3;flex-wrap:wrap;margin-inline-start:auto}
}
@container report-journey (max-width:18rem){
 .report-save-summary>div{grid-template-columns:minmax(0,1fr);gap:4px}
}
@media(max-width:700px){
 .report-journey{padding:16px}
 .report-stage>h2{font-size:var(--type-dialog)}
 .report-inspection-tabs{gap:4px}
 .report-journey .prompt-pair{grid-template-columns:minmax(0,1fr)}
 .report-stage-actions{align-items:stretch}
 .report-stage-actions>.ux-disabled-help,.report-stage-actions>button,.report-next-actions{flex:1 1 max(160px,10rem)}
 .report-stage-actions>.ux-disabled-help>button,.report-next-actions>.ux-disabled-help,.report-next-actions button{flex:1}
}
@media(max-width:700px),(max-height:600px){.report-activity-actions{position:static}}
@media(prefers-reduced-motion:reduce){.report-step{transition:none}}
.report-first{background:transparent;border:0;padding:0;max-width:none}
#reportsView #reportCreatePanel.report-first{box-shadow:none}
.report-first .report-progress[hidden],.report-first #reportStepTitle1[hidden]{display:none}
.report-home:not([hidden]){display:grid;grid-template-columns:minmax(0,1.6fr) minmax(17rem,1fr);align-items:start;gap:0 1rem}
.report-home>#reportSections{grid-column:1/-1}
.report-side-column{display:flex;flex-direction:column;gap:1rem;min-width:0}
.report-draft-shelf{padding:1.25rem;border:1px solid var(--surface-edge);border-radius:var(--radius);background:var(--paper)}
.report-draft-shelf[hidden]{display:none}
.report-draft-shelf>h2{font-size:1.2rem;font-weight:500;margin:0 0 .75rem}
.report-draft-shelf>p{margin:0;line-height:1.5}
.report-draft-rows,.report-preset-list{list-style:none;margin:0;padding:0}
.report-draft-rows{max-block-size:22rem;overflow:auto}
.report-preset-limit{margin:0 0 .75rem;line-height:1.5;color:var(--muted)}
.report-draft-rows>li+li,.report-preset-list>li+li{border-top:1px solid var(--surface-divider)}
.report-draft-copy{display:grid;gap:.15rem;min-width:0;flex:1}
.report-draft-rows .report-tile-open{padding:.55rem .25rem}
.report-draft-rows .report-tile-open>svg:last-child{margin-inline-start:auto}
.report-gallery-header{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:.75rem;margin-bottom:.75rem}
.report-gallery-header>button{max-width:100%;flex:none}
.report-gallery-header>h2{font-size:1.2rem;font-weight:500;margin:0}
.report-gallery-header>button[hidden]{display:none}
.report-gallery-header .report-draft-shortcut{display:none}
.report-defaults:not([hidden]){display:flex;align-items:center;flex-wrap:wrap;gap:0 .75rem;margin-bottom:.75rem}
.report-defaults .report-toolbar-choice{margin:0}
.report-defaults [data-prompt-mode=masked]{color:var(--disclosure-masked)}
.report-defaults [data-prompt-mode=original]{color:var(--disclosure-risk)}
.report-preset-list{border-top:1px solid var(--surface-divider)}
.report-preset-list .report-tile-open{display:grid;grid-template-columns:1.125rem minmax(0,1fr) auto;gap:.75rem;min-height:3.5rem;padding:.6rem .5rem;border:0;border-radius:var(--radius-small);font-weight:var(--weight-regular)}
@media screen and (forced-colors:none){.report-preset-list [data-report-preset=completed]:not(:disabled)>.wire-icon{color:var(--tool-positive)}}
.report-preset-copy{display:grid;grid-template-columns:minmax(8.5rem,.75fr) minmax(0,1.5fr);gap:.75rem;align-items:baseline;min-width:0}
.report-preset-name{font-size:var(--type-reading);font-weight:var(--weight-regular);line-height:1.5;overflow-wrap:anywhere}
.report-preset-description{font-size:var(--type-control);color:var(--muted);line-height:1.5;overflow-wrap:anywhere}
.report-preset-destination{display:flex;align-items:center;gap:.5rem;font-size:var(--type-control);white-space:nowrap}
.report-preset-destination>svg{width:1rem;height:1rem}
.report-resume-preview:not([hidden]){display:flex;align-items:center;gap:.5rem;width:100%;text-align:start;margin-bottom:.75rem}
.report-resume-preview>svg:last-child{margin-inline-start:auto}
#reportsView :is(a,button):is(:link,:visited,:hover,:active,:focus-visible){text-decoration:none}
#reportsView .report-tile-open:focus-visible{outline:2px solid var(--focus);outline-offset:-2px}
.report-home .report-gallery .report-desk[hidden],.report-preset-list[hidden],.report-defaults[hidden],.report-resume-preview[hidden],.report-preset-limit[hidden]{display:none}
#reportsView.report-home #reportCreatePanel{min-width:0;margin:0;padding:1.25rem;border:1px solid var(--surface-edge);background:var(--paper);border-radius:var(--radius)}
#reportsView.report-home #savedReportsPanel.saved-shelf{min-width:0;margin:0;padding:1.25rem}
.report-home .saved-shelf-rows{display:flex;flex-direction:column;gap:0}
.report-home .saved-shelf .saved-report-title{border:0;border-radius:0;border-bottom:1px solid var(--surface-divider);background:transparent;text-align:left}
.report-home .report-gallery .report-desk{display:block;background:transparent;border:0;padding:0}
.report-home .report-draft-fields{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,11rem),max-content));align-items:start;gap:.75rem 1.25rem;margin:.85rem 0 .5rem}
.report-home :is(.report-form-field,.report-draft-fields .report-outline-row){display:grid;justify-items:start;align-content:start;gap:.25rem;max-width:100%;min-width:0;margin:0;padding:0;border:0;font:inherit}
.report-home .report-form-field[hidden]{display:none}
.report-home .report-form-field>label,.report-home .report-draft-fields .report-outline-key{padding:0;margin:0;line-height:var(--leading-control);font-size:var(--type-control)}
.report-home .report-form-field .select-control{max-width:min(100%,20rem)}
.report-draft-management{display:flex;align-items:center;flex-wrap:wrap;gap:.25rem .75rem;min-width:0;max-width:100%}
.report-home .report-draft-fields :is(.report-form-field,.report-outline-row){grid-template-rows:auto auto}
.report-home .report-draft-fields :is(.select-control,.report-toolbar-choice){align-self:start}
.report-home .report-draft-fields .usage-question-controls{margin:0;align-items:start}
.report-home .report-draft-fields .report-toolbar-choice{margin:0}
.report-home .report-draft-fields #reportDeskDates{min-height:max(44px,calc(1lh + 16px));padding-block:8px}
.report-before-prepare #promptOptions{display:grid;gap:.2rem;border:0;margin:0;padding:0}
.report-before-prepare legend{font-weight:var(--weight-medium);margin:0 0 .5rem}
.report-before-prepare #promptOptions .prompt-choice{--choice-ink:var(--muted);display:flex;align-items:flex-start;gap:.55rem;padding:.45rem .6rem;min-height:44px;border:1px solid transparent;border-radius:var(--radius-small);margin:0}
.report-before-prepare #promptOptions [data-prompt-mode=original]{--choice-ink:var(--disclosure-risk)}
.report-before-prepare #promptOptions [data-prompt-mode=masked]{--choice-ink:var(--disclosure-masked)}
.report-before-prepare #promptOptions .prompt-choice:has(:checked){background:color-mix(in srgb,var(--choice-ink) 7%,var(--paper));border-color:var(--choice-ink)}
.report-before-prepare #promptOptions label.prompt-choice:has(input)>span>span{display:block;color:var(--muted);font-size:var(--type-control);font-weight:400}
.report-before-prepare #promptOptions label.prompt-choice:has(input){box-shadow:none}
.report-before-prepare #promptOptions label.prompt-choice:hover{background:var(--hover)}
.report-before-prepare #promptOptions label.prompt-choice:active{background:var(--accent-pressed)}
.report-before-prepare #promptOptions label.prompt-choice:has(:focus-visible){outline:2px solid var(--focus);outline-offset:-2px}
#promptOptions .prompt-choice strong{display:flex;gap:.4em;align-items:center;font-weight:var(--weight-medium)}
#promptOptions .prompt-choice strong svg{width:1em;height:1em;flex:none}
.report-before-prepare .prompt-choice :is(svg,input:checked+span strong){color:var(--choice-ink)}
.report-home .report-outline-action{justify-content:flex-end}
.report-preview-drawer:not([open]){display:none}
.report-preview-drawer{position:fixed;inset:0 0 0 auto;width:min(54rem,85vw);max-width:100vw;height:100dvh;max-height:100dvh;box-sizing:border-box;margin:0;padding:0 1rem 1rem;overflow:auto;overscroll-behavior:contain;border:0;border-inline-start:1px solid var(--surface-edge);border-radius:0;background:var(--canvas);color:var(--ink);box-shadow:var(--surface-shadow);scrollbar-gutter:stable}
.report-preview-drawer[open]{animation:report-drawer-in .2s ease-out}
.report-preview-drawer[open]:not(:modal){inset-block-start:var(--app-header-height,76px);height:calc(100dvh - var(--app-header-height,76px));width:min(54rem,max(61vw,min(32rem,100vw)));z-index:1}
.report-draft-background{max-width:max(14rem,calc(100vw - var(--app-sidebar-width,216px) - min(54rem,61vw) - 4rem));min-width:0}
.report-draft-background h2{margin-top:0}
.report-preview-drawer::backdrop{background:var(--scrim, rgb(0 0 0/.27))}
.report-preview-drawer[open]{display:flex;flex-direction:column;overflow:hidden;padding:0;scrollbar-gutter:auto;container:preview / inline-size}
/* Fill the viewport beside any page scrollbar; a right-anchored 100vw panel would start off-screen by the scrollbar's width. */
.report-preview-drawer:modal{inset:0;width:auto;max-width:100%}
.report-preview-drawer[open]:not(:modal){width:calc(100vw - var(--app-sidebar-width,216px))}
.report-preview-drawer[open][data-maximized]{inset:0;width:100vw;height:100dvh;max-width:100vw;z-index:10}
.report-preview-layout{position:relative;isolation:isolate;flex:1;min-height:0;overflow:clip;display:grid;grid-template-columns:minmax(0,1fr) 0rem}
.report-preview-drawer[data-settings-beside] .report-preview-layout{grid-template-columns:minmax(0,1fr) min(20rem,36%)}
.report-preview-layout>#reportStage3{grid-column:1;grid-row:1;min-width:0;min-height:0;overflow:auto;overscroll-behavior:contain;margin:0;padding:.5rem clamp(.75rem,2vw,1.5rem)}
.report-preview-layout>#reportStage3:has(.report-contained-frame):not([hidden]),
.report-preview-layout #reportReviewBody:has(.report-contained-frame):not([hidden]),
.report-preview-layout .report-document:has(.report-contained-frame){display:flex;flex-direction:column}
.report-preview-layout #reportReviewBody:has(.report-contained-frame),.report-preview-layout .report-document:has(.report-contained-frame){flex:1 0 auto}
.report-preview-drawer .report-preview-layout .document-reading-pane{height:0;flex:1 0 14rem;min-height:14rem;max-height:none}
/* The floor belongs to a previewed web page, not to the pane with its Viewing and file chrome above it. */
.report-preview-drawer .report-preview-layout .prepared-file-reader.document-reading-pane:has(.prepared-file-preview:not([hidden])>.report-frame){min-height:min-content}
.report-preview-drawer .report-preview-layout .prepared-file-reader .prepared-file-preview:has(>.report-frame){min-height:14rem}
.report-settings-drawer{box-sizing:border-box;inset:0 0 0 auto;width:min(20rem,calc(100vw - 2.75rem));max-width:none;max-height:none;height:100%;margin:0;padding:1rem;overflow:auto;overscroll-behavior:contain;border:0;border-inline-start:1px solid var(--surface-edge);border-radius:0;background:var(--floating-paper);color:var(--ink);transform:translateX(100%)}
.report-settings-drawer[open]{transform:none}
.report-settings-drawer[open]:not(:modal){position:absolute;width:min(20rem,36%);z-index:3}
.report-settings-drawer:modal{height:100dvh}
.report-settings-drawer::backdrop{background:var(--scrim)}
.report-settings-heading{display:flex;justify-content:space-between;align-items:center;gap:.5rem}
.report-settings-heading h2{margin:0;font-size:var(--type-heading)}
.report-settings-drawer .report-toolbar-choices{display:grid;justify-items:start;align-content:start;gap:.75rem;min-width:0}
.report-settings-drawer .report-privacy-control{max-width:100%}
.report-preview-drawer .report-drawer-header{position:static;flex:none;gap:.5rem;margin:0;padding:.25rem clamp(.75rem,2vw,1.5rem)}
.report-drawer-header>h2{margin-inline-end:auto}
.report-drawer-header button{min-height:44px}
.report-drawer-header[data-reading]>h2,.report-drawer-header .report-title-field>label{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
.report-drawer-header>.report-title-field{flex:1;min-width:0;margin:0}
.report-drawer-header>.report-title-field input{width:min(100%,32rem);min-height:40px;border-color:transparent;background:transparent;color:var(--ink);font-weight:var(--weight-medium)}
.report-drawer-header>.report-title-field input:is(:hover,:focus-visible){border-color:var(--control)}
.report-drawer-header .report-save-slot{flex:none;margin:0}
.report-preview-layout .report-edit-toolbar{margin-bottom:.5rem}
.report-preview-layout .report-reading-toolbar{padding:.15rem .75rem;border:0;border-bottom:1px solid var(--surface-divider);border-radius:0}
.report-preview-layout .report-document{border-color:var(--surface-edge)}
.report-settings-fallback[hidden]{display:none}
.report-settings-fallback{margin:0}
.report-period-caption[data-prompt-mode=original]{color:var(--disclosure-risk)}
@media(prefers-reduced-motion:no-preference){
 .report-preview-layout{transition:grid-template-columns 320ms cubic-bezier(.2,0,0,1)}
 .report-settings-drawer{transition:transform 320ms cubic-bezier(.2,0,0,1),display 320ms allow-discrete,overlay 320ms allow-discrete}
 @starting-style{.report-settings-drawer[open]{transform:translateX(100%)}}
}
@media(max-width:32rem){.report-drawer-header .icon-action>span{display:none}.report-drawer-header h2{font-size:1rem}}
@container preview (max-width:36rem){
 .report-preview-drawer .report-drawer-header[data-reading]{display:grid;grid-template-columns:minmax(0,1fr) auto auto;gap:4px .35em}
 .report-drawer-header>.report-title-field{grid-area:1/1/2/-1}
 .report-drawer-header>.report-title-field input{width:100%}
 .report-drawer-header .report-drawer-back{min-width:0;justify-self:start}
 .report-drawer-header .report-task-nav>a{white-space:normal;min-height:44px}
 .report-drawer-header>.icon-action>span{display:none}
 #reportExperienceScope{display:flex;flex-wrap:wrap;align-items:baseline;gap:var(--space-xs) var(--space-lg)}
 #reportExperienceScope>span{min-width:0;overflow-wrap:anywhere}
 #reportExperienceScope .report-scope-separator{display:none}
}
@container preview (max-width:19rem){
 .report-preview-drawer .report-drawer-header[data-reading]{grid-template-columns:minmax(0,1fr) auto;padding-inline:.35em}
 .report-drawer-header>.report-save-slot{grid-column:1/-1;justify-self:end}
}
.report-drawer-header{display:flex;align-items:center;justify-content:space-between;gap:.75rem;position:sticky;top:0;z-index:2;background:var(--floating-paper);padding:.4rem 0;margin-bottom:.5rem;border-bottom:1px solid var(--surface-divider)}
.report-drawer-header h2{margin:0;font-size:var(--type-heading,1.25rem)}
.report-preview-drawer #reportReviewBody>h3{display:none}
.report-preview-drawer .prepared-file-reader{height:clamp(14rem,60dvh,52rem)}
.report-preview-drawer .report-name-row{flex-wrap:wrap}
.report-preview-drawer .report-name-row>.report-title-field{flex:1 1 10rem;min-width:min(100%,8rem)}
.report-preview-drawer .report-name-row input{box-sizing:border-box}
@keyframes report-drawer-in{from{transform:translateX(100%)}to{transform:translateX(0)}}
@media(prefers-reduced-motion:reduce){.report-preview-drawer[open]{animation:none}}
@media(max-width:52rem){.report-home:not([hidden]){grid-template-columns:minmax(0,1fr);row-gap:1rem}.report-home>#reportSections{margin-bottom:0}.report-preview-drawer{width:100vw}.report-gallery-header .report-draft-shortcut:not([hidden]){display:inline-flex}.report-preset-copy{grid-template-columns:minmax(0,1fr);gap:.15rem}}
@container report-journey (max-width:34rem){
 .report-preset-copy{grid-template-columns:minmax(0,1fr);gap:.15rem}
 .report-preset-list .report-tile-open{grid-template-columns:1.125rem minmax(0,1fr);row-gap:.2rem}
 .report-preset-list .report-tile-open>svg{align-self:start;margin-top:.2rem}
 .report-preset-destination{grid-column:2;justify-self:end}
}
.report-first .report-stage{margin-top:0}
.report-gallery{max-width:none}
.report-gallery>h2{font-size:1.2rem;font-weight:500;margin:0 0 .75rem}
.report-desk{display:grid;grid-template-columns:minmax(10rem,1fr) minmax(0,3fr);gap:.65rem;align-items:start;background:var(--canvas);border:1px solid var(--surface-edge);border-radius:var(--radius);padding:.5rem}
.report-desk-focus{min-width:0;padding:.6rem .25rem}
.report-desk-focus>h3{margin:.25rem .6rem .6rem;font-size:1rem;font-weight:500}
.report-desk-compact{display:none}
.report-outline{min-width:0;background:var(--paper);border:1px solid var(--surface-edge);border-radius:var(--radius-small);padding:clamp(1rem,2.4vw,2rem)}
.report-outline-label{display:flex;align-items:center;gap:.45rem;color:var(--muted);font-size:var(--type-control);margin:0 0 .65rem}
.report-outline-label svg{width:1rem;height:1rem}
.report-outline>h3{font-size:clamp(1.35rem,1.1rem + 1vw,1.75rem);font-weight:550;line-height:1.25;margin:0}
.report-outline-description{margin:.45rem 0 1.15rem;line-height:1.5;max-width:65ch}
.report-outline-row{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:.15rem .75rem;min-width:0;border-bottom:1px solid var(--surface-divider);padding:.35rem 0}
.report-outline-row>.report-toolbar-choice,.report-outline-row>.report-toolbar-group{margin-left:auto}
.report-outline-row .report-toolbar-choice{justify-content:flex-start;min-width:0;max-width:100%;text-align:left}
.report-outline-row>.report-privacy-control{width:100%;margin:0;max-width:none}
.report-outline-row .report-privacy-control .report-toolbar-group{display:flex;justify-content:space-between;flex-wrap:wrap}
.report-outline-row .report-privacy-control .report-toolbar-group>label{display:block}
.report-outline-row .report-privacy-hint{margin:0 0 .4rem;color:var(--muted)}
.report-outline-row>.report-format-hint{flex-basis:100%;margin:0 0 .4rem}
.report-outline-action{display:flex;align-items:center;justify-content:flex-end;margin-top:1rem}
.report-outline-contents{padding-top:.85rem;margin-top:1rem;border-top:1px solid var(--surface-divider)}
.report-outline-contents h4{font-size:var(--type-reading);font-weight:500;line-height:1.4;margin:0 0 .25rem}
.report-outline-contents p{color:var(--muted);max-width:65ch;line-height:1.5;margin:0}
.report-desk-hint{margin:.55rem 0 0;color:var(--muted)}
#reportActivityOptions[data-desk=true] :is(#reportContinue,#exportBtn,.ux-disabled-help:has(#exportBtn)){display:none}
.report-period-choices{display:flex;flex-wrap:wrap;align-items:center;gap:8px}
.report-period-choices>span{margin-right:8px}
.report-period-choices button{min-height:44px;white-space:normal}
.report-period-choices button[aria-pressed=true]{background:var(--accent-soft);border-color:var(--ink)}
.report-period-caption{font-size:var(--type-control);color:var(--muted);margin:10px 0 18px;line-height:1.5}
.report-tiles{display:grid;gap:.15rem}
.report-tile{min-width:0}
.report-tile-open{display:flex;align-items:center;justify-content:flex-start;gap:.6rem;width:100%;min-height:44px;padding:.45rem .6rem;text-align:left;border:1px solid transparent;border-radius:var(--radius-small);background:transparent;white-space:normal}
.report-tile-open>svg{flex:none;width:1.1rem;height:1.1rem}
.report-tile-open>strong{font-size:var(--type-reading);line-height:1.4;font-weight:400}
.report-tile-open[aria-pressed=true]{background:var(--paper);border-color:var(--control);color:var(--ink)}
.report-tile-open[aria-pressed=true]>strong{font-weight:550}
.report-tile-open:hover:not(:disabled){background:var(--hover)}
.report-tile-open:active:not(:disabled){background:var(--pill-pressed)}
.report-help{display:inline-flex;align-items:center;justify-content:center;min-width:44px;min-height:44px;padding:10px;border-color:transparent;background:transparent}
.report-help>svg{width:16px;height:16px}
.report-gallery-note{font-size:var(--type-control);color:var(--muted);margin:18px 0}
.report-explicit-selection{margin-top:16px;max-width:62rem}
.report-explicit-selection>summary{min-height:44px;align-content:center;cursor:pointer;color:var(--muted)}
.report-explicit-selection[open]>.report-scope-layout{margin-top:16px}
.report-first .report-activity-actions{position:static;background:transparent}
.report-first #reportStage2{display:none!important}
.report-edit-toolbar{margin-bottom:12px}
#workspace:has(>#reportsView:not([hidden]) .report-edit-toolbar:not([hidden]))>.page-heading{flex-direction:row;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:12px}
#workspace:has(>#reportsView:not([hidden]) .report-edit-toolbar:not([hidden]))>.page-heading>div:first-child{flex-basis:auto}
.report-name-row{display:flex;align-items:center;gap:12px}
.report-name-row>.report-title-field{flex:1;margin:0}
.report-edit-toolbar .report-title-field>label{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
.report-first .report-title-field{gap:12px}
.report-first .report-title-field>input{min-height:48px;font-size:1.1875rem}
.report-first .report-title-field>p{display:none}
.report-save-slot{align-self:end}
.report-save-slot button{min-height:48px}
.report-toolbar-choices{display:flex;align-items:flex-start;gap:8px;flex-wrap:wrap;margin-top:8px}
.report-edit-toolbar .report-period-caption{margin:8px 0 0}
.report-edit-toolbar .report-privacy-control label{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
/* A save that needs Check save status reads as one notice: the message and its action share the notice edge and inset. */
#reportJourneyError+#reportSaveBody{box-sizing:border-box;width:fit-content;max-width:min(100%,72ch);margin:0 0 var(--space-lg);padding:var(--space-sm) .75rem .5rem;border-inline-start:2px solid var(--danger)}
#reportJourneyError.stale+#reportSaveBody{border-inline-start-color:var(--warning)}
#reportJourneyError:not([hidden]):has(+#reportSaveBody){margin-block-end:0;padding-block-end:0}
#reportJourneyError+#reportSaveBody>:first-child{margin-block-start:0}
@media(forced-colors:active){#reportJourneyError+#reportSaveBody{border-inline-start-color:CanvasText}}
/* A pending saved-item deletion check rides in the preview panel with the stage's own inset. */
.report-preview-drawer>#savedItemDeletionRecovery{margin:.5rem clamp(.75rem,2vw,1.5rem) 0}
/* The report's own messages ride there too, with the same inset. */
.report-preview-drawer>#reportJourneyError{margin-block-start:.5rem;margin-inline:clamp(.75rem,2vw,1.5rem)}
.report-preview-drawer>#reportJourneyError+[data-stored-refresh-retry]{margin-inline:clamp(.75rem,2vw,1.5rem);align-self:flex-start}
.report-preview-drawer>#reportJourneyError+#reportSaveBody{margin-inline:clamp(.75rem,2vw,1.5rem)}
.report-toolbar-group{display:inline-flex;align-items:center;gap:4px;max-width:100%;min-width:0}
.report-toolbar-group>.report-toolbar-choice{flex:1;min-width:0;text-align:left}
.report-toolbar-choice{display:inline-flex;align-items:center;gap:var(--pill-gap);min-height:44px;white-space:normal}
.report-toolbar-choice:last-child{margin-left:auto}
.report-privacy-control{max-width:28rem;min-width:0}
.report-gallery>.report-privacy-control{margin:18px 0}
.report-privacy-control .report-toolbar-group{gap:10px;flex-wrap:wrap}
.report-privacy-control label{font-size:var(--type-control)}
.report-privacy-control .report-toolbar-choice{flex:none;margin-left:0}
.report-privacy-control .report-toolbar-choice>svg{width:18px;height:18px;flex:none}
.report-privacy-control .report-toolbar-choice>[data-icon-role=chevron]{width:var(--select-chevron-size);height:var(--select-chevron-size)}
.report-privacy-hint,.report-format-hint{margin:6px 0 0;font-size:var(--type-small);line-height:1.5;color:var(--muted)}
.report-format-hint[hidden]{display:none}
.report-settings-drawer .report-format-hint{max-width:100%;margin-top:calc(6px - .75rem)}
#reportPrivacyChoice[data-prompt-mode=masked]{--pill-ink:var(--disclosure-masked);--pill-border:var(--disclosure-masked);--pill-hover-border:var(--disclosure-masked);color:var(--disclosure-masked);border-color:var(--disclosure-masked)}
#reportPrivacyChoice[data-prompt-mode=none]{color:var(--muted)}
.report-privacy-control:has([data-prompt-mode=original]) .report-privacy-hint{color:var(--disclosure-risk)}
@media(forced-colors:active){#reportPrivacyChoice[data-prompt-mode]{color:ButtonText;border-color:ButtonText}}
.report-options-popover{width:min(28rem,calc(100vw - 32px));max-height:calc(100dvh - 48px);overflow:auto;padding:24px;border:1px solid var(--rule);border-radius:12px;background:var(--floating-paper);color:var(--ink);box-shadow:var(--surface-shadow)}
.report-options-popover h2{font-size:1.3125rem;font-weight:500;line-height:1.35;margin:0 0 20px}
#reportActivityOptions:popover-open{display:flex;flex-direction:column;width:min(62rem,calc(100% - 32px));max-height:calc(100dvh - 32px);overflow:clip;padding:0;margin:auto}
.report-selection-header{display:flex;align-items:center;justify-content:space-between;gap:16px;padding:12px 20px;border-bottom:1px solid var(--surface-divider);flex:none}
.report-selection-header h2{margin:0}
.report-selection-header button{min-height:44px}
.report-selection-body{min-height:0;overflow:auto;overscroll-behavior:contain;scrollbar-gutter:stable;padding:16px 20px}
#reportActivityOptions :is(#reportList,.report-request-page){max-height:none;overflow:visible}
#reportActivityOptions .scope-choices{display:grid;gap:4px;grid-template-columns:repeat(3,minmax(0,1fr))}
#reportActivityOptions .scope-choice>span{display:flex;flex-wrap:wrap;gap:0 8px;align-items:baseline}
#reportActivityOptions .scope-choice :is(strong,small){font:inherit}
#reportActivityOptions .scope-choice-help{margin:8px 0 12px}
#reportActivityOptions #reportActivityActions{position:static;flex:none;margin:0;padding:12px 20px;background:var(--floating-paper)}
@media(max-width:700px){
 #reportActivityOptions .scope-choices{grid-template-columns:minmax(0,1fr)}
 #reportActivityOptions .report-selection-body{padding:12px 16px}
 #reportActivityOptions #reportActivityActions{padding:8px 16px;gap:4px 12px}
 #reportActivityOptions .report-activity-summary{flex:1 1 10rem;font-size:var(--type-small)}
}
.report-options-popover :is(fieldset,.report-author-choice){margin:0 0 20px;border:0;padding:0;min-width:0}
${optionRow}{display:grid;grid-template-columns:18px minmax(0,1fr);align-items:start;align-content:center;gap:var(--space-md);min-width:0;min-height:44px;margin:0;padding:var(--space-sm) var(--choice-row-inset);border:0;border-radius:var(--radius-small);background:transparent;color:var(--ink);font-weight:400;line-height:var(--leading-control);cursor:pointer}
${optionRow}>input:is([type=checkbox],[type=radio]){width:18px;height:18px;min-height:0;padding:0;margin:0;margin-block-start:max(0px,calc((1lh - 18px)/2));font:inherit;accent-color:var(--toggle-on)}
${optionRow}:has(>input:checked){background:var(--accent-soft);color:var(--ink);box-shadow:none}
${optionRow}:hover:has(>input:enabled){background:var(--hover)}
${optionRow}:active:has(>input:enabled){background:var(--accent-pressed)}
${optionRow}:has(>input:focus-visible){outline:2px solid var(--focus);outline-offset:-2px}
${optionRow}:has(>input:focus-visible)>input{outline:none}
${optionRow}:has(>input:disabled){cursor:not-allowed;color:var(--muted)}
@media(forced-colors:active){${optionRow}:has(>input:focus-visible){outline-color:Highlight}}
.report-options-popover .prompt-choice strong{font-weight:500}
#reportPrivacyOptions .prompt-choice:has(>input[value=original]:enabled) strong{color:var(--disclosure-risk)}
#reportPrivacyOptions .prompt-choice:has(>input[value=masked]:enabled) strong{color:var(--disclosure-masked)}
.report-options-popover :is(.report-field,.report-author-choice){display:grid;gap:12px;margin:18px 0}
.report-options-popover .report-origin-choice:not([hidden]){display:grid;grid-template-columns:minmax(0,1fr);gap:inherit}
.report-options-popover :is(input:not([type=checkbox]):not([type=radio]),select,textarea){width:100%;min-width:0;min-height:44px}
.report-options-popover .format-choices{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,10rem),1fr));grid-auto-rows:auto;gap:var(--space-xs) var(--space-sm)}
.report-options-popover .format-choices label::before{content:none}
#reportFileOptions.wire-local-choices{width:min(10rem,calc(100vw - 16px));padding:var(--space-xs)}
#reportFileOptions #formatOptions{margin:0}
#reportFileOptions .format-choices{grid-template-columns:1fr;gap:0;margin:0}
#reportFileOptions .format-choices label{padding-block:0;min-height:44px}
#reportFileOptions .format-choices label:has(>input:checked):not(:hover,:active){background:transparent}
.report-options-popover #additionalMasking{margin-top:18px}
.report-options-popover #additionalMasking>label{margin:16px 0 12px}
.report-popover-actions{display:flex;justify-content:flex-end;gap:10px;margin-top:20px}
.report-popover-actions button{min-height:44px}
.report-date-fields{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,9.5em),1fr));gap:var(--space-md) var(--space-lg)}
.report-date-fields>label{display:grid;align-content:end;gap:var(--space-sm);min-width:0;margin:0;line-height:var(--leading-control)}
.report-date-fields .wire-calendar-input{box-sizing:border-box;min-width:0;width:100%;min-height:44px;border-radius:var(--radius-field)}
.report-date-fields>label[hidden]{display:none}
.report-calendar-header{display:flex;align-items:center;justify-content:space-between;margin:var(--space-md) 0 var(--space-xs)}
.report-calendar-header h3{margin:0;font:inherit}
.report-calendar-header button{display:inline-flex;align-items:center;justify-content:center;min-width:44px;min-height:44px;padding:8px;border:0}
.report-calendar-grid{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));row-gap:2px}
.report-calendar-grid>span{text-align:center;font-size:.75rem;color:var(--muted);padding-block:8px}
.report-calendar-day{min-height:44px;min-width:0;border:0;border-radius:4px;padding:8px 0}
.report-calendar-day.in-range{background:var(--accent-soft)}
.report-calendar-day[aria-pressed=true]{background:var(--accent-fill);color:var(--on-accent)}
.report-calendar-day:disabled{color:var(--muted);opacity:.5;cursor:not-allowed;background:transparent}
.wire-calendar-input::-webkit-calendar-picker-indicator{display:none}
.wire-range-calendar>.report-calendar,.wire-range-calendar>.report-date-fields{width:100%;min-width:0}
.wire-range-calendar>.report-period-caption{margin:var(--space-md) 0 0}
:is(.wire-range-calendar>.report-popover-actions,.wire-range-calendar+.report-popover-actions,.comparison-calendar .report-popover-actions){flex-wrap:wrap;gap:var(--space-sm);margin-top:var(--space-lg)}
#analyzeFilterPanel .historical-calendar{grid-column:1/-1;width:min(100%,28rem)}
.decision-body .wire-range-calendar:not([hidden]){display:block;width:min(100%,28rem);margin-block:var(--space-lg)}
.report-first .report-document{border:1px solid color-mix(in srgb,var(--focus) 45%,var(--rule));border-radius:8px;overflow:hidden;background:var(--paper)}
.report-first .report-frame{border:0;border-radius:0;margin:0;display:block;width:100%;min-height:0}
.report-first #reportDecision{border:0;margin:0;padding:0}
.report-first .report-optional-copies,.report-first .report-optional-files{margin-top:16px}
.report-first :is(.report-optional-copies,.report-optional-files)>summary{min-height:44px;align-content:center;cursor:pointer}
.report-first .report-approval:has(>[role=status]:empty){display:none}
.report-save-warning{width:min(32rem,calc(100vw - 32px));padding:26px;border:1px solid var(--disclosure-risk);border-radius:12px;background:var(--floating-paper);color:var(--ink)}
.report-save-warning h2{display:flex;align-items:flex-start;gap:10px;font-size:1.3125rem;line-height:1.35;margin:0 0 20px}
.report-save-warning h2>span{display:inline-flex;align-items:center;height:1.35em;flex:none}
.report-save-warning h2 svg{width:22px;height:22px;color:var(--disclosure-risk)}
.report-save-warning p{line-height:1.6;margin:12px 0}
.report-warning-actions{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;margin-top:24px}
.report-warning-actions button{min-height:44px;height:auto;white-space:normal;line-height:1.5;padding:10px}
.chat-details-kept{--pill-ink:var(--disclosure-risk);--pill-border:var(--disclosure-risk);--pill-hover-border:var(--disclosure-risk);--pill-fill:color-mix(in srgb,var(--disclosure-risk) 7%,var(--paper));--pill-hover:color-mix(in srgb,var(--disclosure-risk) 10%,var(--paper));--pill-pressed:color-mix(in srgb,var(--disclosure-risk) 13%,var(--paper));color:var(--disclosure-risk);border-color:var(--disclosure-risk)}
.report-warning-back{grid-column:1 / -1;justify-self:start;display:inline-flex;align-items:center;gap:8px;border-color:transparent}
.report-warning-back svg{width:16px;height:16px}
.saved-report-purpose{display:block;color:var(--muted);font-size:var(--type-control);font-weight:400;margin-top:8px;line-height:1.5}
.saved-report-table{container:saved-library / inline-size;display:grid;grid-template-columns:minmax(0,1fr) fit-content(18rem) max-content;column-gap:20px}
#reportsView.report-workspace-landing .report-first{margin-bottom:30px}
#reportsView #savedReportsPanel #bundles{padding:0;border:0;border-radius:0;background:transparent;box-shadow:none}
#reportsView #savedReportsPanel.saved-shelf{margin:0 0 1.5rem;padding:.75rem 1rem 1rem;border:1px solid var(--surface-edge);border-radius:var(--radius);background:var(--paper)}
.saved-shelf .saved-library-heading{gap:.35rem 1rem;margin:0 0 .45rem}
.saved-shelf .saved-report-title>.wire-icon:last-child{width:1rem;height:1rem}
.saved-shelf-rows{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,19rem),1fr));gap:.5rem 1rem}
.saved-shelf .saved-report-title{display:grid;grid-template-columns:auto minmax(0,1fr) auto;align-items:center;gap:.65rem;width:100%;padding:.55rem .75rem;border:1px solid var(--rule);background:var(--canvas)}
.saved-shelf .saved-report-title>.wire-icon{margin:0}
.saved-shelf .saved-report-name{overflow-wrap:anywhere}
.saved-shelf #bundleList>p{margin:.25rem 0 0;color:var(--muted)}
.saved-shelf .saved-report-title:is(:hover,:focus-visible):not(:disabled){background:var(--hover);border-color:var(--accent)}
@media(max-width:40rem){
 #reportsView #savedReportsPanel.saved-shelf{padding:10px 12px 12px;margin-bottom:20px}
 .saved-shelf .saved-report-title{gap:8px;padding:8px 10px}
}
.saved-report-rows{display:grid;grid-template-columns:subgrid;grid-column:1 / -1}
#reportsView .saved-library-row,.saved-library-columns{display:grid;grid-template-columns:subgrid;grid-column:1 / -1;align-items:center}
.saved-library-columns{min-height:36px;font-size:var(--type-caption);color:var(--muted)}
.saved-library-columns>:first-child{padding-left:8px}
#reportsView .saved-library-row{padding:6px 0;min-height:56px}
.saved-report-identity{display:flex;align-items:center;gap:8px;min-width:0}
.saved-report-title{display:flex;align-items:start;gap:12px;min-width:0;min-height:44px;padding:4px 8px;border:0;border-radius:var(--radius-small);background:transparent;text-align:left;white-space:normal;font-weight:500}
.saved-report-caption{display:flex;flex-direction:column;gap:2px;min-width:0}
.saved-report-prepared,.saved-report-period{display:block;color:var(--muted);font-size:var(--type-control);font-weight:400;line-height:1.5;overflow-wrap:anywhere}
.saved-period-availability{color:var(--muted);font-size:var(--type-control);line-height:1.5;margin:0 0 12px}
.saved-report-title>.wire-icon{flex:none;width:1.125rem;height:1.125rem;margin-top:.1875rem;color:var(--muted)}
.saved-report-title:is(:hover,:focus-visible):not(:disabled){background:var(--hover);color:var(--ink);text-decoration:none}
.saved-report-title:active:not(:disabled){background:var(--pill-pressed)}
.saved-report-privacy{display:flex;align-items:start;gap:8px;min-width:0;color:var(--muted);font-size:var(--type-control);font-weight:400;line-height:1.5}
.saved-report-privacy>.wire-icon{flex:none;width:1rem;height:1rem;margin-top:.15em}
.saved-report-privacy[data-prompt-mode=masked]{color:var(--disclosure-masked)}
.saved-report-privacy[data-prompt-mode=original]{color:var(--disclosure-risk)}
.saved-reader-title>.saved-report-privacy{margin-top:8px}
@media(forced-colors:active){.saved-report-privacy[data-prompt-mode]{color:CanvasText}}
.saved-report-files{display:inline-flex;align-items:center;justify-content:center;gap:8px}
.saved-report-files>.wire-icon{width:18px;height:18px;flex:none}
#reportsView .saved-library-row>button{margin:0;align-self:center}
.saved-report-actions{display:flex;flex-wrap:wrap;gap:4px;min-width:0;justify-content:flex-end}
.saved-report-actions>button{white-space:nowrap}
.saved-report-actions>.danger{--pill-border:transparent;--pill-hover-border:transparent;--pill-fill:transparent}
.saved-report-menu{position:fixed;inset:auto;margin:0;min-width:180px;max-width:calc(100vw - 24px);max-height:calc(100dvh - 24px);overflow:auto;padding:6px;border:1px solid var(--rule);border-radius:8px;background:var(--floating-paper);color:var(--ink);box-shadow:var(--surface-shadow)}
#reportsView .saved-report-menu>button{display:block;width:100%;min-height:44px;padding:10px 12px;border:0;background:transparent;text-align:left;white-space:normal}
#reportsView .saved-report-menu>button::before{display:none}
#reportsView .saved-report-menu>button:hover{background:var(--hover)}
#reportActivityOptions{width:min(60rem,calc(100vw - 32px))}
.report-reading-toolbar{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;padding:10px 16px;border:1px solid var(--rule);border-bottom:0;border-radius:8px 8px 0 0;background:var(--paper)}
.report-reading-toolbar>label{display:flex;align-items:center;gap:8px;margin:0}
#reportsView .report-reading-toolbar>.select-field{flex-direction:row;flex-wrap:wrap;align-items:center;gap:8px}
#reportsView .report-reading-toolbar>.select-field>label{padding:0}
.report-reading-toolbar .select-control{min-width:9rem}
.report-copy-inspection.document-reading-pane{padding:16px 24px;overflow:auto;overscroll-behavior:contain}
.report-copy-inspection[hidden]{display:none}
.report-copy-inspection .report-read-copy>pre{max-height:none}
.report-document:has(.report-reading-toolbar)>.report-frame{border-radius:0 0 8px 8px}
.prepared-file-reader.prepared-file-reader-single{grid-template-columns:minmax(0,1fr)}
#reportActivityOptions .scope-choices{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:16px}
#reportActivityOptions .report-activity-actions{position:static;background:transparent}
#reportActivityOptions .report-scope-layout{margin-bottom:16px}
@container report-journey (max-width:43rem){
 .report-desk{grid-template-columns:minmax(0,1fr);gap:.35rem}
 .report-desk-focus{padding:.35rem}
 .report-desk-focus>h3,.report-tiles{display:none}
 .report-desk-compact{display:flex;align-items:center;gap:.5rem;flex-wrap:wrap}
 .report-desk-compact select{min-width:0;max-width:100%;min-height:44px;border-radius:var(--radius-field);padding-block:.35rem}
}
@container saved-library (max-width:52rem){
 .saved-library-tools{width:100%;margin-inline-start:0}
 .saved-report-table{grid-template-columns:minmax(0,1fr)}
 .saved-library-columns{display:none}
 #reportsView .saved-library-row{grid-template-columns:minmax(0,1fr);gap:8px;padding-block:12px}
 .saved-report-identity{grid-column:1;grid-row:1}
 .saved-report-privacy{grid-column:1;grid-row:2;padding-left:8px}
 .saved-report-actions{grid-column:1;grid-row:3;justify-content:flex-start}
}
@media(max-width:700px){
 .report-first{padding:0}.report-name-row{gap:8px}.report-name-row>.report-title-field{min-width:0}.report-save-slot{margin-left:auto}.report-toolbar-choice:last-child{margin-left:0}.report-options-popover{padding:20px}.report-save-warning{padding:20px}
 .report-edit-toolbar .report-privacy-control{flex-basis:100%;max-width:none}
 .report-edit-toolbar .report-privacy-hint{margin:0}
 .report-reading-toolbar{gap:4px;padding:4px 12px}
 .report-reading-toolbar .select-control{min-width:7rem}
 #reportActivityOptions .scope-choices{grid-template-columns:1fr;gap:8px}
}
`;
