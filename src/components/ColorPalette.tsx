import { useEffect, useRef } from "react";
import { TRACK_COLORS } from "../lib/types";

/** The five the app has always used, plus four that sit well beside them. */
export const COLOR_PRESETS = [...TRACK_COLORS, "#7f9a4e", "#b0536f", "#5f6a73", "#c8c2b6"];

type Props = {
  x: number;
  y: number;
  current: string;
  onPick: (color: string) => void;
  onClose: () => void;
};

/**
 * The colour picker: a small palette of presets, opened from "Change colour"
 * on a track. Picking one applies it straight away; clicking anywhere else or
 * Escape closes without changing anything.
 */
export default function ColorPalette({ x, y, current, onPick, onClose }: Props) {
  const ref = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const away = (event: PointerEvent) => {
      if (ref.current !== null && !ref.current.contains(event.target as Node)) onClose();
    };
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("pointerdown", away);
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("pointerdown", away);
      window.removeEventListener("keydown", key);
    };
  }, [onClose]);

  const left = Math.max(8, Math.min(x, window.innerWidth - 190));
  const top = Math.max(8, Math.min(y, window.innerHeight - 110));

  return (
    <div className="color-pop" ref={ref} style={{ left, top }}>
      <span className="color-pop-title">Track colour</span>
      <div className="color-swatches">
        {COLOR_PRESETS.map((color) => (
          <button
            key={color}
            className={`swatch${color === current ? " on" : ""}`}
            style={{ background: color }}
            title={color}
            aria-label={`Colour ${color}`}
            onClick={() => onPick(color)}
          />
        ))}
      </div>
    </div>
  );
}
