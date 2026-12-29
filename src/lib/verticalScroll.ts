// The track column and the arrangement's lane stack show the same rows, so they
// have to sit on the same vertical scroll. Each one clips to its own box: with
// more tracks than the window is tall, the rows past the last visible one would
// otherwise be unreachable. Whichever of the two the wheel is over publishes its
// position here and the other follows.
const EVENT = "spicylab:vertical-scroll";

export function publishVerticalScroll(top: number) {
  window.dispatchEvent(new CustomEvent<{ top: number }>(EVENT, { detail: { top } }));
}

export function onVerticalScroll(handler: (top: number) => void) {
  const listener = (event: Event) => {
    const detail = (event as CustomEvent<{ top: number }>).detail;
    if (detail) handler(detail.top);
  };
  window.addEventListener(EVENT, listener);
  return () => window.removeEventListener(EVENT, listener);
}
