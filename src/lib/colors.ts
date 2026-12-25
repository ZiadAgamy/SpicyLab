/**
 * One colour per track, derived from its position (direction 03, note 8.1).
 * The palette repeats after five tracks.
 */
export const TRACK_PALETTE = ["#d9382f", "#c08a3e", "#4e8f86", "#4e7fb0", "#8b6fae"];

export function trackColor(index: number): string {
  return TRACK_PALETTE[((index % TRACK_PALETTE.length) + TRACK_PALETTE.length) % TRACK_PALETTE.length];
}
