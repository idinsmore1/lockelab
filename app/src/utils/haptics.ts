import { prefersReducedMotion } from "../hooks/swipeMath";

/**
 * Triggers a subtle tactile tick on devices that support the Vibration API
 * (e.g., Android Chrome PWAs), skipping when reduced motion is preferred.
 */
export function triggerLightHaptic(durationMs = 8): void {
  if (typeof window === "undefined" || typeof navigator === "undefined") return;
  if (prefersReducedMotion()) return;
  try {
    navigator.vibrate?.(durationMs);
  } catch {
    // Ignore unsupported or permission-blocked vibration calls.
  }
}
