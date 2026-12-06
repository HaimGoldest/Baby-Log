/** Long enough to feel, short enough to read as a tick rather than a buzz. */
const TAP_PULSE_MS = 10;

/**
 * A short haptic tick that confirms a touch action, where the Vibration API
 * exists (Android browsers). A no-op elsewhere, iOS Safari included, which has
 * no Vibration API. Skipped before the user's first interaction with the page,
 * when browsers block vibration and log a warning instead.
 */
export function hapticTap(): void {
  if (!('vibrate' in navigator)) return;
  if (navigator.userActivation?.hasBeenActive === false) return;

  navigator.vibrate(TAP_PULSE_MS);
}
