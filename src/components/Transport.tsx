import { useEffect, useRef, useState } from "react";
import { Play, Record, Stop } from "@phosphor-icons/react";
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
          <Play size={16} weight="regular" />
        </button>
        <button
          className="btn transport-btn stop"
          onClick={onStop}
          title="Stop — returns the playhead to the start"
          aria-label="Stop"
        >
          <Stop size={16} weight="regular" />
        </button>
        <button
          className="btn transport-btn"
          disabled
          title="Record arm arrives with audio clips"
          aria-label="Record"
        >
          <Record size={16} weight="regular" />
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
          title="Tempo at the playhead (20–300). With the playhead on a tempo change this sets that change; before the first change it sets the tempo the project starts at."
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
