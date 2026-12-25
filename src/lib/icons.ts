import type { IconWeight } from "@phosphor-icons/react";

/**
 * One rule for icon weight across the app.
 *
 * An icon that shows a state (play while playing, record while armed, mute on,
 * solo on, a toggle that is on) is filled while that state is on and regular
 * while it is off. An icon that is only an action (import, add track, split,
 * duplicate, delete, zoom, menu) stays regular. Plus and minus are bold.
 *
 * New icons call this instead of picking a weight themselves, so the rule
 * cannot drift component by component.
 */
export function stateWeight(active: boolean): IconWeight {
  return active ? "fill" : "regular";
}

/** Icons that are pure actions, with no on/off state to show. */
export const ACTION_WEIGHT: IconWeight = "regular";

/** Plus and minus read better with the extra stroke. */
export const STEP_WEIGHT: IconWeight = "bold";
