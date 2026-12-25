// Zoom maths for the arrangement, kept pure so it can be checked in node.
export const MIN_PX_PER_BEAT = 8;
export const MAX_PX_PER_BEAT = 400;

/** Wheel delta (px) to a new scale. Up zooms in, down zooms out. */
export function zoomFromWheel(pxPerBeat: number, deltaY: number): number {
  const next = pxPerBeat * Math.exp(-deltaY * 0.0015);
  return Math.min(MAX_PX_PER_BEAT, Math.max(MIN_PX_PER_BEAT, next));
}

/** The beat sitting under the pointer, given the scroller's own scrollLeft. */
export function beatUnderPointer(
  scrollLeft: number,
  offset: number,
  pxPerBeat: number
): number {
  return (scrollLeft + offset) / pxPerBeat;
}

/** scrollLeft that keeps `beat` at `offset` from the scroller's left edge. */
export function anchorScrollLeft(
  beat: number,
  offset: number,
  pxPerBeat: number
): number {
  return Math.max(0, beat * pxPerBeat - offset);
}
