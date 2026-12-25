// Wheel-zoom maths, checked without a window. Run with:
//   npx esbuild scripts/zoom-check.ts --bundle --platform=node --format=esm --outfile=/tmp/zoom-check.mjs && node /tmp/zoom-check.mjs
import {
  MAX_PX_PER_BEAT,
  MIN_PX_PER_BEAT,
  anchorScrollLeft,
  beatUnderPointer,
  zoomFromWheel,
} from "../src/lib/zoom.ts";

let failures = 0;
const check = (name: string, ok: boolean, detail = "") => {
  if (!ok) failures += 1;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${detail ? ` (${detail})` : ""}`);
};
const near = (a: number, b: number, tol = 1e-6) => Math.abs(a - b) <= tol;

check("wheel up zooms in", zoomFromWheel(16, -120) > 16, `${zoomFromWheel(16, -120).toFixed(3)}`);
check("wheel down zooms out", zoomFromWheel(16, 120) < 16, `${zoomFromWheel(16, 120).toFixed(3)}`);

const up = zoomFromWheel(16, -120);
check("in then out returns to 16", near(zoomFromWheel(up, 120), 16, 1e-9), `${zoomFromWheel(up, 120).toFixed(9)}`);

check("clamps at the low end", zoomFromWheel(MIN_PX_PER_BEAT, 4000) === MIN_PX_PER_BEAT);
check("clamps at the high end", zoomFromWheel(MAX_PX_PER_BEAT, -4000) === MAX_PX_PER_BEAT);

let px = 16;
let scrollLeft = 0;
const offset = 420;
const beatBefore = beatUnderPointer(scrollLeft, offset, px);
for (let i = 0; i < 8; i += 1) {
  const next = zoomFromWheel(px, -120);
  scrollLeft = anchorScrollLeft(beatBefore, offset, next);
  px = next;
  const beatNow = beatUnderPointer(scrollLeft, offset, px);
  check(`zoom step ${i + 1}: beat under pointer holds`, near(beatNow, beatBefore, 1e-9), `${beatNow.toFixed(6)} vs ${beatBefore.toFixed(6)}`);
}

check("left edge clamps at zero", anchorScrollLeft(0.5, 900, 16) === 0);

console.log(failures === 0 ? "all zoom checks pass" : `${failures} zoom check(s) failed`);
if (failures > 0) process.exit(1);
