import { useEffect, useState } from "react";
import type { Project, Track } from "../lib/types";

type Props = {
  project: Project;
  selectedTrack: string | null;
  meters: Record<string, number>;
  masterDb: number;
  onSelectTrack: (id: string) => void;
  onUpdateTrack: (id: string, patch: Partial<Track>) => void;
  onMasterGain: (gain: number) => void;
  onNoteOn: (trackId: string, note: number) => void;
  onNoteOff: (trackId: string, note: number) => void;
};

const KEYS = 25; // two octaves from C
const BLACK = [1, 3, 6, 8, 10];

function meterWidth(db: number): string {
  const clamped = Math.max(-60, Math.min(0, db));
  return `${((clamped + 60) / 60) * 100}%`;
}

function gainToDb(gain: number): string {
  if (gain <= 0.001) return "-inf";
  return `${(20 * Math.log10(gain)).toFixed(1)}`;
}

export default function Mixer({
  project,
  selectedTrack,
  meters,
  masterDb,
  onSelectTrack,
  onUpdateTrack,
  onMasterGain,
  onNoteOn,
  onNoteOff,
}: Props) {
  const [tab, setTab] = useState<"mixer" | "keys">("mixer");
  const selected = project.tracks.find((track) => track.id === selectedTrack) ?? null;
  const instrument = selected && selected.kind === "instrument" ? selected : null;

  useEffect(() => {
    if (!instrument && tab === "keys") setTab("mixer");
  }, [instrument, tab]);

  return (
    <section className="dock">
      <div className="dock-tabs">
        <button
          className={`dock-tab${tab === "mixer" ? " current" : ""}`}
          onClick={() => setTab("mixer")}
        >
          Mixer
        </button>
        <button
          className={`dock-tab${tab === "keys" ? " current" : ""}`}
          onClick={() => setTab("keys")}
          disabled={!instrument}
          title={instrument ? "Play the selected instrument" : "Select an instrument track"}
        >
          Instrument
        </button>
        <button className="dock-tab" disabled title="Piano roll is not built yet">
          Piano roll
        </button>
        <button className="dock-tab" disabled title="Browser is not built yet">
          Browser
        </button>
        <span className="dock-note">
          {project.tracks.length} track{project.tracks.length === 1 ? "" : "s"} · master{" "}
          {gainToDb(project.master_gain)} dB
        </span>
      </div>

      <div className="dock-body">
        {tab === "keys" && instrument && (
          <div className="keyboard">
            {Array.from({ length: KEYS }, (_, index) => {
              const note = 48 + index + instrument.synth.octave * 12;
              const black = BLACK.includes(index % 12);
              return (
                <button
                  key={index}
                  className={`key${black ? " black" : ""}`}
                  onPointerDown={(event) => {
                    event.currentTarget.setPointerCapture(event.pointerId);
                    onNoteOn(instrument.id, note);
                  }}
                  onPointerUp={() => onNoteOff(instrument.id, note)}
                  onPointerLeave={() => onNoteOff(instrument.id, note)}
                  title={`MIDI note ${note}`}
                >
                  {index % 12 === 0 ? `C${Math.floor(index / 12) + 3}` : ""}
                </button>
              );
            })}
            <div className="keys-settings">
              <label>
                wave
                <select
                  value={instrument.synth.wave}
                  onChange={(event) =>
                    onUpdateTrack(instrument.id, {
                      synth: {
                        ...instrument.synth,
                        wave: event.target.value as "sine" | "saw" | "square",
                      },
                    })
                  }
                >
                  <option value="sine">sine</option>
                  <option value="saw">saw</option>
                  <option value="square">square</option>
                </select>
              </label>
              <label>
                octave
                <select
                  value={instrument.synth.octave}
                  onChange={(event) =>
                    onUpdateTrack(instrument.id, {
                      synth: { ...instrument.synth, octave: Number(event.target.value) },
                    })
                  }
                >
                  <option value={-2}>-2</option>
                  <option value={-1}>-1</option>
                  <option value={0}>0</option>
                  <option value={1}>+1</option>
                  <option value={2}>+2</option>
                </select>
              </label>
            </div>
          </div>
        )}

        {tab === "mixer" && (
          <div className="mixer">
            {project.tracks.length === 0 && (
              <p className="empty-note">No tracks to mix yet.</p>
            )}

            {project.tracks.map((track) => {
              const db = meters[track.id] ?? -60;
              return (
                <div
                  key={track.id}
                  className={`strip${selectedTrack === track.id ? " selected" : ""}`}
                  onPointerDown={() => onSelectTrack(track.id)}
                >
                  <div className="strip-head">
                    <span className="strip-dot" style={{ background: track.color }} />
                    <span className="strip-name">{track.name}</span>
                    <span className="strip-kind">{track.kind === "audio" ? "A" : "M"}</span>
                  </div>

                  <div className="strip-meter">
                    <div
                      className="strip-meter-fill"
                      style={{ width: meterWidth(db) }}
                    />
                  </div>

                  <label className="strip-slider">
                    <span>vol {gainToDb(track.gain)}</span>
                    <input
                      type="range"
                      min={0}
                      max={2}
                      step={0.01}
                      value={track.gain}
                      onChange={(event) =>
                        onUpdateTrack(track.id, { gain: Number(event.target.value) })
                      }
                    />
                  </label>

                  <label className="strip-slider">
                    <span>
                      pan{" "}
                      {track.pan === 0
                        ? "C"
                        : `${track.pan < 0 ? "L" : "R"}${Math.round(Math.abs(track.pan) * 100)}`}
                    </span>
                    <input
                      type="range"
                      min={-1}
                      max={1}
                      step={0.01}
                      value={track.pan}
                      onChange={(event) =>
                        onUpdateTrack(track.id, { pan: Number(event.target.value) })
                      }
                    />
                  </label>

                  <div className="strip-fx">
                    <button
                      className={`fx-btn${track.filter.enabled ? " on" : ""}`}
                      onClick={() =>
                        onUpdateTrack(track.id, {
                          filter: { ...track.filter, enabled: !track.filter.enabled },
                        })
                      }
                      title="Low-pass filter insert"
                    >
                      LP
                    </button>
                    <input
                      className="fx-slider"
                      type="range"
                      min={200}
                      max={18000}
                      step={50}
                      value={track.filter.cutoff_hz}
                      onChange={(event) =>
                        onUpdateTrack(track.id, {
                          filter: { ...track.filter, cutoff_hz: Number(event.target.value) },
                        })
                      }
                      title={`Filter cutoff ${Math.round(track.filter.cutoff_hz)} Hz`}
                    />
                  </div>

                  <div className="strip-fx">
                    <button
                      className={`fx-btn${track.delay.enabled ? " on" : ""}`}
                      onClick={() =>
                        onUpdateTrack(track.id, {
                          delay: { ...track.delay, enabled: !track.delay.enabled },
                        })
                      }
                      title="Delay insert"
                    >
                      DLY
                    </button>
                    <input
                      className="fx-slider"
                      type="range"
                      min={30}
                      max={900}
                      step={5}
                      value={track.delay.time_ms}
                      onChange={(event) =>
                        onUpdateTrack(track.id, {
                          delay: { ...track.delay, time_ms: Number(event.target.value) },
                        })
                      }
                      title={`Delay time ${Math.round(track.delay.time_ms)} ms`}
                    />
                  </div>
                </div>
              );
            })}

            <div className="strip master">
              <div className="strip-head">
                <span className="strip-dot" style={{ background: "#e8eaf0" }} />
                <span className="strip-name">Master</span>
              </div>
              <div className="strip-meter">
                <div className="strip-meter-fill" style={{ width: meterWidth(masterDb) }} />
              </div>
              <label className="strip-slider">
                <span>vol {gainToDb(project.master_gain)}</span>
                <input
                  type="range"
                  min={0}
                  max={2}
                  step={0.01}
                  value={project.master_gain}
                  onChange={(event) => onMasterGain(Number(event.target.value))}
                />
              </label>
              <div className="strip-foot">out 1-2</div>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
