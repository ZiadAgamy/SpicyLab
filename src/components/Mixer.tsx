import { useEffect, useRef, useState } from "react";
import * as api from "../lib/api";
import { PianoKeys, Plugs, SlidersHorizontal } from "@phosphor-icons/react";
import type {
  AutoParam,
  Clip,
  MediaAsset,
  Note,
  Project,
  SnapMode,
  Track,
} from "../lib/types";
import { trackColor } from "../lib/colors";
import { ACTION_WEIGHT } from "../lib/icons";
import { Fader, Slider } from "./Controls";
import Browser from "./Browser";
import type { ApplyTarget } from "./ClipEditor";
import type { SpicyDevice, SpicyEffect } from "../lib/devices";
import InstrumentPanel from "./InstrumentPanel";
import PianoRoll from "./PianoRoll";
import MidiIn from "./MidiIn";
import ContextMenu from "./ContextMenu";

export type DockTab = "mixer" | "keys" | "piano" | "browser";

type Props = {
  project: Project;
  selectedTrack: string | null;
  meters: Record<string, number>;
  masterDb: number;
  tab: DockTab;
  onTab: (tab: DockTab) => void;
  /** Whether the dock is showing. It slides down out of view when it is not. */
  open: boolean;
  onToggleOpen: () => void;
  /** Send a channel into a bus, or back to the master with null. */
  onRoute: (id: string, output: string | null) => void;
  /** Add or remove a send from a channel into a bus. */
  onSend: (id: string, to: string) => void;
  /** The MIDI clip the piano roll is editing, when one is selected. */
  pianoClip: Clip | null;
  /** Notes sounding from the computer keyboard, drawn lit on the keys. */
  heldNotes: number[];
  pianoTrack: Track | null;
  playheadBeat: number;
  pxPerBeat: number;
  snap: SnapMode;
  grid: SnapMode;
  onToggleSnap: () => void;
  onCycleSnap: () => void;
  onNotes: (clipId: string, notes: Note[]) => void;
  onSelectTrack: (id: string) => void;
  onUpdateTrack: (id: string, patch: Partial<Track>) => void;
  onMasterGain: (gain: number) => void;
  /** Open the effect rack for a track, or "master" for the master bus. */
  onFx: (target: string) => void;
  /** Open the plugin panel for a channel that already has one loaded. */
  onVst: (target: string) => void;
  /** Put a plugin from the browser on a channel. */
  onAddPlugin: (channel: string, plugin: api.VstInfo) => void;
  /** Put a sample from the browser on the timeline. */
  onSample: (path: string) => void;
  /** Load one of SpicyLab's own instruments on a track. */
  onDevice: (trackId: string, device: SpicyDevice) => void;
  /** Put one of SpicyLab's own effects on a channel. */
  onEffect: (channel: string, effect: SpicyEffect) => void;
  /** Changes when the setup wizard closes: the browser re-reads the library. */
  libraryVersion: number;
  /** The sample the clip editor is working on, when one was clicked. */
  browserPick: api.SampleEntry | null;
  onPick: (sample: api.SampleEntry | null) => void;
  /** The audio clip selected on the timeline, and its file. */
  editClip: Clip | null;
  editAsset: MediaAsset | null;
  onApplyEdit: (asset: MediaAsset, target: ApplyTarget) => void;
  onUpdateClip: (clipId: string, patch: Partial<Clip>, coalesce?: boolean) => void;
  onShowLane: (trackId: string, param: AutoParam) => void;
  onNotice: (text: string | null) => void;
  /** Take the plugin off a channel. */
  onRemoveVst: (target: string) => void;
  onLoadSample: (trackId: string) => void;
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
  if (!Number.isFinite(db) || db <= -59.9) return "pk -inf";
  return `pk ${db.toFixed(1)}`;
}

/** The fader travels in decibels, -60 at the bottom to +6 at the top, so every
 * number on its scale sits where the fader actually is. */
const FADER_MIN_DB = -60;
const FADER_MAX_DB = 6;
const FADER_SCALE = [6, 0, -6, -12, -24, -36, -48];

function gainToFader(gain: number): number {
  if (gain <= 0.000001) return 0;
  const db = 20 * Math.log10(gain);
  return Math.max(0, Math.min(1, (db - FADER_MIN_DB) / (FADER_MAX_DB - FADER_MIN_DB)));
}

function faderToGain(fraction: number): number {
  const db = FADER_MIN_DB + Math.max(0, Math.min(1, fraction)) * (FADER_MAX_DB - FADER_MIN_DB);
  return 10 ** (db / 20);
}

/** Where a scale number sits on the fader, from the bottom. */
function scaleAt(db: number): string {
  const fraction = (db - FADER_MIN_DB) / (FADER_MAX_DB - FADER_MIN_DB);
  return `${Math.max(0, Math.min(1, fraction)) * 100}%`;
}

/** The numbers beside a fader, each one level with the fader's own travel. */
function Scale() {
  return (
    <div className="scale">
      {FADER_SCALE.map((db) => (
        <b key={db} style={{ bottom: scaleAt(db) }}>
          {db > 0 ? `+${db}` : db}
        </b>
      ))}
    </div>
  );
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

const NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];

/** MIDI note number to the name it is played as (60 is C4). */
export function noteName(note: number): string {
  return `${NAMES[note % 12]}${Math.floor(note / 12) - 1}`;
}

export default function Mixer({
  project,
  selectedTrack,
  meters,
  masterDb,
  tab,
  onTab,
  open,
  onToggleOpen,
  onRoute,
  onSend,
  pianoClip,
  heldNotes,
  pianoTrack,
  playheadBeat,
  pxPerBeat,
  snap,
  grid,
  onToggleSnap,
  onCycleSnap,
  onNotes,
  onSelectTrack,
  onUpdateTrack,
  onMasterGain,
  onFx,
  onVst,
  onAddPlugin,
  onSample,
  onDevice,
  onEffect,
  libraryVersion,
  browserPick,
  onPick,
  editClip,
  editAsset,
  onApplyEdit,
  onUpdateClip,
  onShowLane,
  onNotice,
  onRemoveVst,
  onLoadSample,
  onNoteOn,
  onNoteOff,
}: Props) {
  // The routing menu: which channel it belongs to, and where it was asked for.
  const [routeMenu, setRouteMenu] = useState<{
    id: string;
    x: number;
    y: number;
    kind: "out" | "send";
  } | null>(null);

  const setTab = onTab;
  const selected = project.tracks.find((track) => track.id === selectedTrack) ?? null;
  const instrument = selected && selected.kind === "instrument" ? selected : null;

  useEffect(() => {
    if (!instrument && tab === "keys") setTab("mixer");
  }, [instrument, tab, setTab]);

  // --tab instrument opens the dock on the keyboard once a track is selected
  const askedTab = useRef(false);
  useEffect(() => {
    if (askedTab.current || !instrument) return;
    askedTab.current = true;
    api
      .launchTab()
      .then((tab) => {
        if (tab === "instrument") setTab("keys");
      })
      .catch(() => undefined);
  }, [instrument]);

  // The dock keeps its full height while it slides, so its contents move down
  // out of view instead of being squashed on the way.
  const dockBase = tab === "piano" || tab === "browser" ? 366 : 272;
  // A short window must still show the timeline. The dock gives up height
  // before the lanes do, so at 1280x740 two lanes stay on screen instead of
  // the arrangement collapsing to nothing under its header rows.
  const [viewportHeight, setViewportHeight] = useState(() => window.innerHeight);
  useEffect(() => {
    const onResize = () => setViewportHeight(window.innerHeight);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  const dockHeight = Math.max(196, Math.min(dockBase, viewportHeight - 544));

  return (
    <div className="dock-wrap">
    <section
      className={`dock${open ? "" : " dock-shut"}${dockHeight < dockBase ? " dock-short" : ""}`}
      style={{ height: open ? dockHeight : 0 }}
    >
      <div
        className="dock-slide"
        style={{
          height: dockHeight,
          transform: open ? "translateY(0px)" : `translateY(${dockHeight}px)`,
        }}
      >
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
        <button
          className={`dock-tab${tab === "piano" ? " on" : ""}`}
          onClick={() => setTab("piano")}
          disabled={!pianoClip}
          title={
            pianoClip
              ? "Edit the selected MIDI clip"
              : "Select a MIDI clip to open the piano roll"
          }
        >
          <PianoKeys size={13} weight={ACTION_WEIGHT} />
          Piano roll
        </button>
        <button
          className={`dock-tab${tab === "browser" ? " on" : ""}`}
          onClick={() => setTab("browser")}
          title="Plugins on this machine, and the sample packs"
        >
          <Plugs size={13} weight={ACTION_WEIGHT} />
          Browser
        </button>
        <span className="dock-note">
          {project.tracks.length} track{project.tracks.length === 1 ? "" : "s"} · master{" "}
          {gainToDb(project.master_gain)} dB
        </span>
        <button
          className="dock-collapse"
          onClick={onToggleOpen}
          title="Hide the bottom panel"
        >
          <span className="dock-chev" />
        </button>
      </div>

      <div className="dbody">
        {tab === "browser" && (
          <Browser
            selectedTrack={selected}
            landingTrack={
              selected && selected.kind === "audio"
                ? selected
                : project.tracks.find((track) => track.kind === "audio") ?? null
            }
            onAdd={onAddPlugin}
            onSample={onSample}
            onDevice={onDevice}
            onEffect={onEffect}
            libraryVersion={libraryVersion}
            pick={browserPick}
            onPick={onPick}
            clip={editClip}
            clipAsset={editAsset}
            onApplyEdit={onApplyEdit}
            onUpdateClip={onUpdateClip}
            onShowLane={onShowLane}
            onNotice={onNotice}
          />
        )}
        {tab === "keys" && instrument && (
          <div className="dbody-keys-wrap">
          <MidiIn />
          <div className="dbody-keys">
            <InstrumentPanel
              track={instrument}
              onChange={(patch) => onUpdateTrack(instrument.id, patch)}
              sampleName={
                project.media.find((item) => item.id === instrument.sample?.media_id)?.name ?? null
              }
              onLoadSample={() => onLoadSample(instrument.id)}
            />
          <div className="keyboard">
            {(() => {
              const octave = instrument.synth.octave;
              const notes = Array.from({ length: KEYS }, (_, index) =>
                Math.min(127, Math.max(0, 48 + index + octave * 12))
              );
              const whiteCount = notes.filter((_, index) => !BLACK.includes(index % 12)).length;
              const whiteWidth = 100 / whiteCount;
              let whiteIndex = -1;
              return notes.map((note, index) => {
                const black = BLACK.includes(index % 12);
                if (!black) whiteIndex += 1;
                const left = black
                  ? (whiteIndex + 0.68) * whiteWidth
                  : whiteIndex * whiteWidth;
                return (
                  <button
                    key={index}
                    className={`key ${black ? "black" : "white"}${
                      heldNotes.includes(note) ? " held" : ""
                    }`}
                    style={{
                      left: `${left}%`,
                      width: `${black ? whiteWidth * 0.62 : whiteWidth}%`,
                    }}
                    onPointerDown={(event) => {
                      event.currentTarget.setPointerCapture(event.pointerId);
                      onNoteOn(instrument.id, note);
                    }}
                    onPointerUp={() => onNoteOff(instrument.id, note)}
                    onPointerLeave={() => onNoteOff(instrument.id, note)}
                    title={`MIDI note ${note} · ${noteName(note)}`}
                  >
                    {!black && note % 12 === 0 ? noteName(note) : ""}
                  </button>
                );
              });
            })()}
          </div>
          </div>
          </div>
        )}

        {tab === "piano" && !(pianoClip && pianoTrack) && (
          <div className="dock-empty">
            <p className="dock-empty-title">Piano roll</p>
            <p className="empty-sub">
              Pick a MIDI clip on the timeline first: the roll writes into the clip you select.
            </p>
          </div>
        )}

        {tab === "piano" && pianoClip && pianoTrack && (
          <PianoRoll
            timeSig={project.time_sig}
            clip={pianoClip}
            track={pianoTrack}
            tempo={project.tempo}
            pxPerBeat={pxPerBeat}
            snap={snap}
            grid={grid}
            onToggleSnap={onToggleSnap}
            onCycleSnap={onCycleSnap}
            playheadBeat={playheadBeat}
            onNotes={(notes) => onNotes(pianoClip.id, notes)}
          />
        )}

        {tab === "mixer" && (
          <div className="mixer">
            {project.tracks.map((track, index) => {
              const db = meters[track.id] ?? -60;
              const gainFraction = gainToFader(track.gain);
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
                    <i className="dot" style={{ background: track.color || trackColor(index) }} />
                    <span>{track.name}</span>
                  </div>

                  <div className="sbody">
                    <Scale />
                    <Fader
                      value={gainFraction}
                      onChange={(next) => onUpdateTrack(track.id, { gain: faderToGain(next) })}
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
                    <button
                      className={`fxbtn${track.output ? " on" : ""}`}
                      onClick={(event) => {
                        event.stopPropagation();
                        const box = event.currentTarget.getBoundingClientRect();
                        setRouteMenu({ id: track.id, x: box.left, y: box.top - 4, kind: "out" });
                      }}
                      title={
                        track.output
                          ? `${track.name} plays into ${
                              project.tracks.find((item) => item.id === track.output)?.name ??
                              "a bus that is gone"
                            }`
                          : `${track.name} plays into the master`
                      }
                    >
                      {track.output ? "BUS" : "OUT"}
                    </button>
                    <button
                      className={`fxbtn${(track.sends ?? []).length > 0 ? " on" : ""}`}
                      onClick={(event) => {
                        event.stopPropagation();
                        const box = event.currentTarget.getBoundingClientRect();
                        setRouteMenu({ id: track.id, x: box.left, y: box.top - 4, kind: "send" });
                      }}
                      title="Extra feeds into other buses"
                    >
                      SND
                    </button>
                    <button
                      className={`fxbtn${(track.fx ?? []).length > 0 ? " on" : ""}`}
                      onClick={(event) => {
                        event.stopPropagation();
                        onFx(track.id);
                      }}
                      title={`Effects on ${track.name} (${(track.fx ?? []).length})`}
                    >
                      FX
                    </button>
                    <button
                      className={`fxbtn vstbtn${track.vst ? " on" : ""}`}
                      onClick={(event) => {
                        event.stopPropagation();
                        onVst(track.id);
                      }}
                      title={
                        track.vst
                          ? `${track.vst.name} on ${track.name}`
                          : `No plugin on ${track.name} yet`
                      }
                    >
                      {track.vst ? "VST" : "VST+"}
                    </button>
                    {track.vst && (
                      <button
                        className="fxbtn vstx"
                        onClick={(event) => {
                          event.stopPropagation();
                          onRemoveVst(track.id);
                        }}
                        title={`Take ${track.vst.name} off ${track.name}`}
                      >
                        ×
                      </button>
                    )}
                  </div>
                  <div className="sread">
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
                <Scale />
                <Fader
                  value={gainToFader(project.master_gain)}
                  onChange={(next) => onMasterGain(faderToGain(next))}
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
                <button
                  className={`fxbtn${(project.master_fx ?? []).length > 0 ? " on" : ""}`}
                  onClick={(event) => {
                    event.stopPropagation();
                    onFx("master");
                  }}
                  title={`Effects on the master bus (${(project.master_fx ?? []).length})`}
                >
                  FX
                </button>
                <button
                  className={`fxbtn vstbtn${project.master_vst ? " on" : ""}`}
                  onClick={(event) => {
                    event.stopPropagation();
                    onVst("master");
                  }}
                  title={
                    project.master_vst
                      ? `${project.master_vst.name} on the master bus`
                      : "No plugin on the master bus yet"
                  }
                >
                  {project.master_vst ? "VST" : "VST+"}
                </button>
                {project.master_vst && (
                  <button
                    className="fxbtn vstx"
                    onClick={(event) => {
                      event.stopPropagation();
                      onRemoveVst("master");
                    }}
                    title={`Take ${project.master_vst.name} off the master bus`}
                  >
                    ×
                  </button>
                )}
              </div>
              <div className="sread">
                <span className="sdb">{gainToDb(project.master_gain)} dB</span>
                <span className="speak">2 ch</span>
              </div>
            </div>
          </div>
        )}
        {routeMenu && (
          <ContextMenu
            x={routeMenu.x}
            y={routeMenu.y}
            onClose={() => setRouteMenu(null)}
            items={
              routeMenu.kind === "out"
                ? [
                    { label: "Master", onSelect: () => onRoute(routeMenu.id, null) },
                    ...project.tracks
                      .filter((track) => track.bus && track.id !== routeMenu.id)
                      .map((track) => ({
                        label: track.name,
                        onSelect: () => onRoute(routeMenu.id, track.id),
                      })),
                  ]
                : project.tracks
                    .filter((track) => track.bus && track.id !== routeMenu.id)
                    .map((track) => {
                      const on = (
                        project.tracks.find((item) => item.id === routeMenu.id)?.sends ?? []
                      ).some((send) => send.to === track.id);
                      return {
                        label: `${on ? "Remove send to " : "Send to "}${track.name}`,
                        onSelect: () => onSend(routeMenu.id, track.id),
                      };
                    })
            }
          />
        )}
      </div>
      </div>
    </section>
    {!open && (
      <button
        className="dock-restore"
        onClick={onToggleOpen}
        title="Show the bottom panel"
      >
        <span className="dock-chev up" />
      </button>
    )}
    </div>
  );
}
