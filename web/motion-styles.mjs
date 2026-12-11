// WIRE's shared screen motion: pressed controls, and menus that open from their control. A closing menu fades out but is
// inert from the moment it closes, so the next key, click or scroll never lands in it. Timing and distance come from
// the --motion-* tokens; only opacity and transform move, so nothing shifts the layout.
const menus = ":is(.select-popup,.wire-local-choices,.saved-report-menu,.report-draft-picker,.wire-feedback-panel)[popover]";
// A press tints the control's existing face quickly and eases off on release. Its geometry never changes (design: text actions).
const pressed = ":is(button,.button-link):active:not(:disabled,[aria-disabled=true])";

export const motionStyles = `
@media(prefers-reduced-motion:no-preference) {
 ${pressed},${pressed}::before {transition-duration:var(--motion-press)}
 ${menus} {
  /* Growing from a point just past the trigger edge equals a short drop plus the scale. Unlike a starting offset, the origin
     applies at once, so a menu placed above its trigger after the motion began still opens from the trigger. */
  transform-origin:50% calc(-1 * var(--motion-menu-shift) / (1 - var(--motion-menu-scale)));
  transition:opacity var(--motion-exit) ease-in,overlay var(--motion-exit) allow-discrete,display var(--motion-exit) allow-discrete;
 }
 ${menus}:is([data-side=top],.wire-feedback-panel) {transform-origin:50% calc(100% + var(--motion-menu-shift) / (1 - var(--motion-menu-scale)))}
 ${menus}:popover-open {
  animation:none;opacity:1;transform:none;
  transition:opacity var(--motion-menu-in) var(--motion-ease-out),transform var(--motion-menu-move) var(--motion-ease-out);
 }
 @starting-style {${menus}:popover-open {opacity:0;transform:scale(var(--motion-menu-scale))}}
}
/* Closing starts the fade, and the menu stops taking input at once: focus inside it moves out, and pointers and wheels reach the page. */
${menus}:not(:popover-open) {opacity:0;interactivity:inert;pointer-events:none}
/* Reduced motion keeps a short fade (a change of opacity moves nothing). Like the notices, it outranks the page-wide reset. */
@media(prefers-reduced-motion:reduce) {
 ${menus}:popover-open {opacity:1;animation:none;transition:opacity var(--motion-reduced-fade) ease-out!important}
 @starting-style {${menus}:popover-open {opacity:0}}
}
`;
