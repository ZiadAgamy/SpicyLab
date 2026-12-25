import { useEffect, useRef, useState } from "react";
import type { TransportState } from "../lib/api";
import { formatClock, formatDb, formatPosition } from "../lib/api";

type Props = {
  transport: TransportState | null;
  meterDb: number;
  onPlay: () => void;
  onStop: () => void;
  onTempo: (bpm: number) => void;
};

export default function Transport({ transport, meterDb, onPlay, onStop, onTempo }: Props) {
  const [tempoText, setTempoText] = useState("120.0");
  const editing = useRef(false);

  useEffect(() => {
    if (!editing.current) {
      setTempoText((transport?.tempo ?? 120).toFixed(1));
    }
  }, [transport?.tempo]);

  const commitTempo = () => {
    editing.current = false;
    const parsed = Number.parseFloat(tempoText);
    if (!Number.isFinite(parsed)) {
      setTempoText((transport?.tempo ?? 120).toFixed(1));
      return;
    }
    const clamped = Math.min(300, Math.max(20, parsed));
    setTempoText(clamped.toFixed(1));
    onTempo(clamped);
  };

  const playing = transport?.playing ?? false;
  const meterPercent = Math.max(0, Math.min(1, (meterDb + 60) / 60));

  return (
    <section className="transport">
      <div className="transport-group">
        <button
          className={`btn transport-btn play${playing ? " active" : ""}`}
          onClick={onPlay}
          title="Play — starts the audio engine"
          aria-label="Play"
        >
          <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
            <path d="M4 2.5 13 8l-9 5.5z" fill="currentColor" />
          </svg>
        </button>
        <button
          className="btn transport-btn stop"
          onClick={onStop}
          title="Stop — returns the playhead to the start"
          aria-label="Stop"
        >
          <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
            <rect x="3" y="3" width="10" height="10" rx="1" fill="currentColor" />
          </svg>
        </button>
        <button
          className="btn transport-btn"
          disabled
          title="Record arm arrives with audio clips"
          aria-label="Record"
        >
          <span className="rec-dot" />
        </button>
      </div>

      <div className="readouts">
        <div className="readout">
          <span className="readout-label">bars . beats . ticks</span>
          <span className="readout-value mono">{formatPosition(transport)}</span>
        </div>
        <div className="readout">
          <span className="readout-label">time</span>
          <span className="readout-value mono dim">{formatClock(transport)}</span>
        </div>
      </div>

      <div className="tempo">
        <input
          className="tempo-input mono"
          value={tempoText}
          inputMode="decimal"
          onFocus={() => {
            editing.current = true;
          }}
          onChange={(e) => setTempoText(e.target.value)}
          onBlur={commitTempo}
          onKeyDown={(e) => {
            if (e.key === "Enter") e.currentTarget.blur();
            if (e.key === "Escape") {
              editing.current = false;
              setTempoText((transport?.tempo ?? 120).toFixed(1));
              e.currentTarget.blur();
            }
          }}
          title="Project tempo in BPM (20–300)"
        />
        <span className="tempo-label">BPM</span>
      </div>

      <div className="meter">
        <div className="meter-head">
          <span className="meter-label">master</span>
          <span className="meter-value mono">{formatDb(meterDb)}</span>
        </div>
        <div className="meter-track">
          <div className="meter-fill" style={{ width: `${meterPercent * 100}%` }} />
          <div className="meter-marks" />
        </div>
      </div>
    </section>
  );
}
