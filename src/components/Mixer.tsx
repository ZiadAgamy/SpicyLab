import { useEffect, useRef, useState } from "react";
import { PianoKeys, SlidersHorizontal } from "@phosphor-icons/react";
import type { Project, Track } from "../lib/types";
import { trackColor } from "../lib/colors";
import { ACTION_WEIGHT } from "../lib/icons";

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

const KEYS = 25;
const BLACK = [1, 3, 6, 8, 10];
const METER_SEGMENTS = 20;

function gainToDb(gain: number): string {
  if (gain <= 0.001) return "-inf";
  return `${(20 * Math.log10(gain)).toFixed(1)}`;
}

function dbToFraction(db: number): number {
  if (!Number.isFinite(db)) return 0;
  return Math.max(0, Math.min(1, (db + 60) / 60));
}

function peakLabel(db: number): string {
  if (!Number.isFinite(db) || db <= -59.9) return "pk -";
  return `pk ${db.toFixed(1)}`;
}

function panLabel(pan: number): string {
  if (Math.abs(pan) < 0.005) return "C";
  return `${pan < 0 ? "L" : "R"}${Math.round(Math.abs(pan) * 100)}`;
}

function cutoffLabel(hz: number): string {
  return hz >= 1000 ? `${(hz / 1000).toFixed(2)}k` : `${Math.round(hz)}`;
}

/** Segmented level meter, driven by engine dBFS. */
function Meter({ db, width = 10 }: { db: number; width?: number }) {
  const lit = Math.round(dbToFraction(db) * METER_SEGMENTS);
  return (
    <div className="meter" style={{ width, flexBasis: width }}>
      {Array.from({ length: METER_SEGMENTS }, (_, index) => {
        const zone =
          index >= METER_SEGMENTS - 3 ? " r" : index >= METER_SEGMENTS - 6 ? " a" : "";
        return <i key={index} className={`seg${index < lit ? ` on${zone}` : ""}`} />;
      })}
    </div>
  );
}

/** Horizontal slider: value 0..1, optional centre tick, drag anywhere to set. */
function Slider({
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
function Fader({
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
      <div className="dhead">
        <button
          className={`dock-tab${tab === "mixer" ? " on" : ""}`}
          onClick={() => setTab("mixer")}
        >
          <SlidersHorizontal size={13} weight={ACTION_WEIGHT} />
          Mixer
        </button>
        <button
          className={`dock-tab${tab === "keys" ? " on" : ""}`}
          onClick={() => setTab("keys")}
          disabled={!instrument}
          title={instrument ? "Play the selected instrument" : "Select an instrument track"}
        >
          <PianoKeys size={13} weight={ACTION_WEIGHT} />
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

      <div className="dbody">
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
            {project.tracks.map((track, index) => {
              const db = meters[track.id] ?? -60;
              const gainFraction = Math.max(0, Math.min(1, track.gain / 2));
              const cutoffFraction = Math.max(
                0,
                Math.min(
                  1,
                  (Math.log(track.filter.cutoff_hz) - Math.log(200)) /
                    (Math.log(18000) - Math.log(200))
                )
              );
              const delayFraction = Math.max(0, Math.min(1, (track.delay.time_ms - 30) / 870));
              return (
                <div
                  key={track.id}
                  className={`strip${selectedTrack === track.id ? " selected" : ""}`}
                  onPointerDown={() => onSelectTrack(track.id)}
                >
                  <div className="sname">
                    <i className="dot" style={{ background: trackColor(index) }} />
                    <span>{track.name}</span>
                  </div>

                  <div className="sbody">
                    <div className="scale">
                      <b>+6</b>
                      <b>0</b>
                      <b>-12</b>
                      <b>-24</b>
                      <b>-48</b>
                    </div>
                    <Fader
                      value={gainFraction}
                      onChange={(next) => onUpdateTrack(track.id, { gain: next * 2 })}
                      title={`Volume ${gainToDb(track.gain)} dB`}
                    />
                    <Meter db={db} />
                    <div className="ctrls">
                      <div className="ctl">
                        <span className="k">Pan</span>
                        <Slider
                          value={(track.pan + 1) / 2}
                          centre
                          onChange={(next) => onUpdateTrack(track.id, { pan: next * 2 - 1 })}
                          title="Pan"
                        />
                        <span className="v num">{panLabel(track.pan)}</span>
                      </div>
                      <div className="ctl">
                        <button
                          className={`tg${track.filter.enabled ? " on" : ""}`}
                          onClick={(event) => {
                            event.stopPropagation();
                            onUpdateTrack(track.id, {
                              filter: { ...track.filter, enabled: !track.filter.enabled },
                            });
                          }}
                          title="Low-pass filter insert"
                        >
                          LP
                        </button>
                        <Slider
                          value={cutoffFraction}
                          onChange={(next) =>
                            onUpdateTrack(track.id, {
                              filter: {
                                ...track.filter,
                                cutoff_hz: Math.round(
                                  Math.exp(
                                    Math.log(200) + next * (Math.log(18000) - Math.log(200))
                                  )
                                ),
                              },
                            })
                          }
                          title={`Filter cutoff ${Math.round(track.filter.cutoff_hz)} Hz`}
                        />
                        <span className="v num">{cutoffLabel(track.filter.cutoff_hz)}</span>
                      </div>
                      <div className="ctl">
                        <button
                          className={`tg${track.delay.enabled ? " on" : ""}`}
                          onClick={(event) => {
                            event.stopPropagation();
                            onUpdateTrack(track.id, {
                              delay: { ...track.delay, enabled: !track.delay.enabled },
                            });
                          }}
                          title="Delay insert"
                        >
                          DLY
                        </button>
                        <Slider
                          value={delayFraction}
                          onChange={(next) =>
                            onUpdateTrack(track.id, {
                              delay: { ...track.delay, time_ms: Math.round(30 + next * 870) },
                            })
                          }
                          title={`Delay time ${Math.round(track.delay.time_ms)} ms`}
                        />
                        <span className="v num">{Math.round(track.delay.time_ms)} ms</span>
                      </div>
                    </div>
                  </div>

                  <div className="sfoot">
                    <span className="sdb">{gainToDb(track.gain)} dB</span>
                    <span className="speak">{peakLabel(db)}</span>
                  </div>
                </div>
              );
            })}

            <div className="strip master">
              <div className="sname">
                <i className="dot" style={{ background: "#cfd4d9" }} />
                <span>Master</span>
              </div>
              <div className="sbody">
                <div className="scale">
                  <b>+6</b>
                  <b>0</b>
                  <b>-12</b>
                  <b>-24</b>
                  <b>-48</b>
                </div>
                <Fader
                  value={Math.max(0, Math.min(1, project.master_gain / 2))}
                  onChange={(next) => onMasterGain(next * 2)}
                  title={`Master volume ${gainToDb(project.master_gain)} dB`}
                />
                <div className="mmeters">
                  <Meter db={masterDb} width={9} />
                  <Meter db={masterDb} width={9} />
                </div>
                <div className="mread">
                  <span>Peak</span>
                  <b className="num">
                    {Number.isFinite(masterDb) && masterDb > -59.9 ? masterDb.toFixed(1) : "-inf"}
                  </b>
                  <em>dB</em>
                </div>
              </div>
              <div className="sfoot">
                <span className="sdb">{gainToDb(project.master_gain)} dB</span>
                <span className="speak">2 ch</span>
              </div>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
