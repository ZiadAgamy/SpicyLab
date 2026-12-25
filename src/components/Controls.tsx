import { useRef } from "react";

/** Horizontal slider: value 0..1, optional centre tick, drag anywhere to set. */
export function Slider({
  value,
  onChange,
  centre = false,
  title,
}: {
  value: number;
  onChange: (next: number) => void;
  centre?: boolean;
  title: string;
}) {
  const ref = useRef<HTMLDivElement | null>(null);

  const set = (clientX: number) => {
    const el = ref.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const next = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
    onChange(next);
  };

  return (
    <div
      className="sld"
      ref={ref}
      title={title}
      onPointerDown={(event) => {
        event.currentTarget.setPointerCapture(event.pointerId);
        set(event.clientX);
      }}
      onPointerMove={(event) => {
        if (event.buttons === 1) set(event.clientX);
      }}
    >
      <i style={{ left: `${Math.max(0, Math.min(1, value)) * 100}%` }} />
      {centre && <em />}
    </div>
  );
}

/** Vertical fader: value 0..1 from the bottom. */
export function Fader({
  value,
  onChange,
  title,
}: {
  value: number;
  onChange: (next: number) => void;
  title: string;
}) {
  const ref = useRef<HTMLDivElement | null>(null);

  const set = (clientY: number) => {
    const el = ref.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const next = 1 - (clientY - rect.top) / Math.max(1, rect.height);
    onChange(Math.max(0, Math.min(1, next)));
  };

  return (
    <div
      className="fader"
      ref={ref}
      title={title}
      onPointerDown={(event) => {
        event.currentTarget.setPointerCapture(event.pointerId);
        set(event.clientY);
      }}
      onPointerMove={(event) => {
        if (event.buttons === 1) set(event.clientY);
      }}
    >
      <i className="slot" />
      <i
        className="cap"
        style={{ bottom: `calc(${Math.max(0, Math.min(1, value)) * 100}% - 6px)` }}
      >
        <b />
        <b />
      </i>
    </div>
  );
}
