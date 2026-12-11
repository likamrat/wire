// WIRE's shared screen motion: pressed controls, and menus that open from their control. Timing and distance come from
// the --motion-* tokens; only opacity and transform move, so nothing shifts the layout.
const menus = ":is(.select-popup,.wire-local-choices,.saved-report-menu,.report-draft-picker,.wire-feedback-panel)[popover]";
// Wide rows, joined segments and toggles, and controls that own a transform keep their pressed paint without shrinking.
const steady = ".wire-search-hit,.saved-report-summary,.saved-report-title,.reader-section-toggle,.source-toggle,.reader-call-toggle,"
    + ".full-text-toggle,.prompt-preview-toggle,.wire-account-trigger,.report-tile-open,.analyze-tool-action,.scroll-jump-button,.select-all,"
    + ".select-option,.time-column,.comparison-pattern-title,.draft-choice,.docs-source-option,.saved-report-menu>button,"
    + ".wire-account-list>button,.wire-account-submenu>button,.trends-choice,.trends-measure,[aria-pressed],[role=tab],[role=switch],[role=radio]";
const pressable = `:is(button,.button-link):where(:not(${steady}))`;
const icon = `:is(.icon-only,.ux-copy,.navigation-collapse,.wire-toast-close):where(:not(${steady}))`;

export const motionStyles = `
@media(prefers-reduced-motion:no-preference) {
 ${pressable} {transition:var(--state-transition),transform var(--motion-release) var(--motion-ease-out)}
 ${pressable}:active:not(:disabled,[aria-disabled=true]) {transform:scale(var(--motion-press-scale));transition:var(--state-transition),transform var(--motion-press) var(--motion-ease-out)}
 ${icon}:active:not(:disabled,[aria-disabled=true]) {transform:scale(var(--motion-press-scale-icon))}
 ${menus} {
  /* Growing from a point just past the trigger edge equals a short drop plus the scale. Unlike a starting offset, the origin
     applies at once, so a menu placed above its trigger after the motion began still opens from the trigger. */
  transform-origin:50% calc(-1 * var(--motion-menu-shift) / (1 - var(--motion-menu-scale)));opacity:0;
  transition:opacity var(--motion-exit) ease-in,overlay var(--motion-exit) allow-discrete,display var(--motion-exit) allow-discrete;
 }
 ${menus}:is([data-side=top],.wire-feedback-panel) {transform-origin:50% calc(100% + var(--motion-menu-shift) / (1 - var(--motion-menu-scale)))}
 ${menus}:popover-open {
  animation:none;opacity:1;transform:none;
  transition:opacity var(--motion-menu-in) var(--motion-ease-out),transform var(--motion-menu-move) var(--motion-ease-out),
   overlay var(--motion-menu-move) allow-discrete,display var(--motion-menu-move) allow-discrete;
 }
 @starting-style {${menus}:popover-open {opacity:0;transform:scale(var(--motion-menu-scale))}}
}
/* Reduced motion keeps a short fade (a change of opacity moves nothing). Like the notices, it outranks the page-wide reset. */
@media(prefers-reduced-motion:reduce) {
 ${menus} {opacity:0;transition:opacity var(--motion-reduced-fade) ease-out,overlay var(--motion-reduced-fade) allow-discrete,display var(--motion-reduced-fade) allow-discrete!important}
 ${menus}:popover-open {opacity:1;animation:none}
 @starting-style {${menus}:popover-open {opacity:0}}
}
`;
