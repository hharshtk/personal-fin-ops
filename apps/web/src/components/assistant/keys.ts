/** Controls that Space presses. */
const SPACE_CONTROLS = "button, a[href], summary, [role=button], [role=checkbox], [role=radio], [role=switch], [role=tab], [role=menuitem], [role=option]";

/**
 * Whether Space should talk to the assistant rather than do what it does
 * where the user is. Never while typing. On a button the user reached with
 * the keyboard, Space keeps pressing it; on one they last clicked with the
 * mouse (no focus ring), Space talks.
 */
export function spaceStartsVoice(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return true;
  if (target.isContentEditable || target.closest("input, textarea, select")) return false;
  const control = target.closest(SPACE_CONTROLS);
  return !control || !control.matches(":focus-visible");
}

/** Whether Enter would submit or press something itself here, so a shortcut must leave it alone. */
export function enterIsTaken(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable || target.closest("textarea")) return true;
  // Enter in a text field submits its form by itself.
  if (target instanceof HTMLInputElement) return true;
  const control = target.closest(SPACE_CONTROLS);
  return Boolean(control?.matches(":focus-visible"));
}
