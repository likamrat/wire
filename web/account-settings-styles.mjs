export const accountSettingsStyles = `
.wire-account-slot {margin-top:auto;min-width:0}
.wire-account-entry {width:170px;max-width:100%;padding-top:20px}
.wire-account-trigger {display:grid;grid-template-columns:28px minmax(0,1fr);gap:8px;align-items:center;justify-content:start;width:100%;min-height:44px;padding:6px 8px;text-align:left;border:0;border-radius:8px;background:transparent;box-shadow:none;color:var(--ink)}
.wire-account-trigger::before {display:none}
.wire-account-trigger:is(:hover,[aria-expanded=true]) {background:var(--hover)}
.wire-account-trigger:active {background:var(--pill-pressed)}
.wire-account-trigger:focus-visible {outline:2px solid var(--focus);outline-offset:2px}
.wire-account-avatar {display:grid;place-items:center;flex:none;width:32px;height:32px;border:1px solid var(--control);border-radius:50%;overflow:hidden;background:var(--canvas);color:var(--muted);font-size:14px}
.wire-account-avatar img {width:100%;height:100%;object-fit:cover}
.wire-account-avatar>.wire-icon {width:20px;height:20px}
.wire-account-copy {display:flex;flex-direction:column;min-width:0;white-space:nowrap}
.wire-account-copy>span,.wire-account-copy>small {overflow:hidden;text-overflow:ellipsis}
.wire-account-copy>span {font-size:var(--type-control);line-height:1.3}
.wire-account-copy>small {font-size:var(--type-caption);line-height:1.4;color:var(--muted)}
.wire-account-trigger .wire-account-avatar {width:28px;height:28px}
.wire-account-menu {--paper:var(--floating-paper);--pill-fill:var(--paper);position:fixed;inset:auto;margin:0;width:min(304px,calc(100vw - 24px));max-height:calc(100dvh - 24px);overflow:auto;padding:8px;border:1px solid var(--rule);border-radius:12px;background:var(--paper);color:var(--ink);box-shadow:var(--surface-shadow);opacity:0;transform-origin:24px 100%;transition:opacity var(--motion-exit) ease-in,overlay var(--motion-exit) allow-discrete,display var(--motion-exit) allow-discrete}
.wire-account-menu:popover-open {opacity:1;transform:none;transition:opacity var(--motion-menu-in) var(--motion-ease-out),transform var(--motion-menu-move) var(--motion-ease-out),overlay var(--motion-menu-move) allow-discrete,display var(--motion-menu-move) allow-discrete}
@starting-style {.wire-account-menu:popover-open {opacity:0;transform:translateY(var(--motion-menu-shift)) scale(var(--motion-menu-scale))}}
.wire-account-submenu {width:min(240px,calc(100vw - 24px));transform-origin:0 0}
.wire-account-submenu:popover-open {transition:opacity var(--motion-submenu-in) var(--motion-ease-out),transform var(--motion-submenu-in) var(--motion-ease-out),overlay var(--motion-submenu-in) allow-discrete,display var(--motion-submenu-in) allow-discrete}
@starting-style {.wire-account-submenu:popover-open {opacity:0;transform:translateX(calc(-1 * var(--motion-submenu-shift)))}}
.wire-account-identity {display:flex;align-items:center;gap:14px;min-height:64px;padding:10px 14px}
.wire-account-identity .wire-account-avatar {width:40px;height:40px}
.wire-account-identity>div {min-width:0}
.wire-account-identity p {margin:0;font-weight:var(--weight-strong);overflow-wrap:anywhere}
.wire-account-identity small {display:block;margin-top:3px;overflow-wrap:anywhere;font-size:var(--type-small);color:var(--muted)}
.wire-account-rule {border:0;border-top:1px solid var(--rule);margin:8px 12px}
:is(.wire-account-list,.wire-account-submenu)>button {display:flex;align-items:center;gap:14px;width:100%;min-height:48px;padding:12px 14px;border:0;border-radius:8px;background:none;box-shadow:none;color:var(--ink);font-size:var(--type-reading);font-weight:400;line-height:1.25;white-space:nowrap;text-align:left;justify-content:flex-start}
:is(.wire-account-list,.wire-account-submenu)>button::before {display:none}
:is(.wire-account-list,.wire-account-submenu)>button>svg {flex:none}
:is(.wire-account-list,.wire-account-submenu)>button:disabled {opacity:1;color:var(--muted);cursor:not-allowed}
:is(.wire-account-list,.wire-account-submenu)>button:not(:disabled):is(:hover,[aria-expanded=true]) {background:var(--hover)}
:is(.wire-account-list,.wire-account-submenu)>button:not(:disabled):active {background:var(--pill-pressed)}
:is(.wire-account-list,.wire-account-submenu)>button:focus-visible {outline:2px solid var(--focus);outline-offset:-2px}
.wire-account-menu:focus-visible {outline:2px solid var(--focus);outline-offset:2px}
.wire-account-label {flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis}
.wire-account-end {display:inline-flex;color:var(--muted)}
.wire-account-hint,.wire-account-state {color:var(--muted);font-size:var(--type-small)}
.wire-account-state {display:inline-flex;align-items:center;gap:6px}
.wire-account-dot {flex:none;width:8px;height:8px;border-radius:50%;background:var(--unknown)}
[data-tone=running] .wire-account-dot {background:var(--success)}
[data-tone=attention] .wire-account-dot {background:var(--warning)}
[data-tone=pending] .wire-account-dot {background:none;box-shadow:inset 0 0 0 1.5px var(--unknown)}
.wire-account-list>.wire-account-sign-out:not(:disabled) {color:var(--danger)}
.wire-account-check {display:inline-flex;justify-content:center;width:20px;visibility:hidden}
[aria-checked=true]>.wire-account-check {visibility:visible}
.wire-account-confirm {padding:12px 14px 8px}
.wire-account-confirm-title {margin:0 0 14px;font-size:var(--type-reading)}
.wire-account-confirm-actions {display:grid;grid-template-columns:1fr 1fr;gap:8px}.wire-account-error {margin:8px 12px;font-size:var(--type-small);line-height:var(--leading-ui);color:var(--muted)}
.wire-account-profile-message {margin:8px 12px;font-size:var(--type-small);line-height:var(--leading-ui);color:var(--muted);overflow-wrap:anywhere}
.wire-connection-effect {color:var(--muted)}
.wire-account-error[data-tone=unconfirmed] {color:var(--warning)}
.wire-account-error[data-tone=error] {color:var(--danger)}
@media(min-width:700px) {
 .app-sidebar:has(.wire-account-slot:not([hidden])) {display:flex;flex-direction:column}
 .app-sidebar:has(.wire-account-slot:not([hidden]))>.navigation-content {flex:1;min-height:0}
 :root[data-navigation=collapsed] .app-sidebar .wire-account-copy {width:0;opacity:0;visibility:hidden}
}
@media(max-width:699px) {
 .navigation-drawer:has(.wire-account-slot:not([hidden]))[open] {display:flex;flex-direction:column}
 .navigation-drawer:has(.wire-account-slot:not([hidden])) #drawerContent {flex:1;display:flex;min-height:0}
 .navigation-drawer:has(.wire-account-slot:not([hidden])) #drawerContent>.navigation-content {flex:1;min-height:0}
 .navigation-drawer .wire-account-entry {width:100%}
 .navigation-drawer .wire-account-trigger {padding-inline:10px}
}
@media(prefers-reduced-motion:reduce) {
 .wire-account-trigger {animation:none!important;transition:none!important}
 /* A short fade moves nothing; like the notices, it outranks the page-wide reset. */
 .wire-account-menu,.wire-account-menu:popover-open {transform:none;transition:opacity var(--motion-reduced-fade) ease-out,overlay var(--motion-reduced-fade) allow-discrete,display var(--motion-reduced-fade) allow-discrete!important}
 @starting-style {.wire-account-menu:popover-open {transform:none}}
}
@media(forced-colors:active) {
 .wire-account-avatar,.wire-account-menu {border-color:ButtonText}
 .wire-account-trigger:focus-visible,:is(.wire-account-list,.wire-account-submenu)>button:focus-visible {outline-color:Highlight}
 .wire-account-dot {background:CanvasText}
}
`;
