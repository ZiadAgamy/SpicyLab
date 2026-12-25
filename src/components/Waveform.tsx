import { useEffect, useRef } from "react";
import type { Clip, MediaAsset } from "../lib/types";

type Props = {
  asset: MediaAsset | undefined;
  clip: Clip;
  width: number;
  height: number;
  color: string;
};

/** Draws the real peaks of the decoded file, for the part of it this clip shows. */
export default function Waveform({ asset, clip, width, height, color }: Props) {
  const ref = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas || !asset) return;
    const dpr = window.devicePixelRatio || 1;
    const w = Math.max(1, Math.floor(width));
    const h = Math.max(1, Math.floor(height));
    canvas.width = Math.floor(w * dpr);
    canvas.height = Math.floor(h * dpr);
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, w, h);

    const peaks = asset.peaks;
    if (!peaks.length || asset.duration_sec <= 0) return;

    const total = peaks.length;
    const from = Math.floor((clip.source_offset_sec / asset.duration_sec) * total);
    const to = Math.floor(
      ((clip.source_offset_sec + clip.duration_sec) / asset.duration_sec) * total
    );
    const span = Math.max(1, to - from);
    const mid = h / 2;

    ctx.fillStyle = color;
    for (let x = 0; x < w; x += 1) {
      const p0 = from + Math.floor((x / w) * span);
      const p1 = from + Math.floor(((x + 1) / w) * span);
      let lo = 0;
      let hi = 0;
      for (let p = p0; p < Math.max(p1, p0 + 1) && p < total; p += 1) {
        lo = Math.min(lo, peaks[p][0]);
        hi = Math.max(hi, peaks[p][1]);
      }
      const y0 = mid - hi * mid * 0.92;
      const y1 = mid - lo * mid * 0.92;
      ctx.fillRect(x, y0, 1, Math.max(1, y1 - y0));
    }
  }, [asset, clip.source_offset_sec, clip.duration_sec, width, height, color]);

  return <canvas ref={ref} className="waveform" style={{ width, height }} />;
}
