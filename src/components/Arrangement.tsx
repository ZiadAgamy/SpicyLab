import { useCallback, useEffect, useRef, useState } from "react";
import { Minus, Plus, UploadSimple } from "@phosphor-icons/react";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import type { TransportState } from "../lib/api";
import type { Clip, Project, SnapMode, Track, TrackKind } from "../lib/types";
import { BEATS_PER_BAR, projectEndBeat, snapBeat } from "../lib/types";
import Waveform from "./Waveform";

type Drag = {
  id: string;
  mode: "move" | "trim-start" | "trim-end";
  startX: number;
  start: number;
  offset: number;
  duration: number;
};

type Props = {
  project: Project;
  transport: TransportState | null;
  pxPerBeat: number;
  setPxPerBeat: (n: number) => void;
  snap: SnapMode;
  setSnap: (mode: SnapMode) => void;
  selectedClip: string | null;
  selectedTrack: string | null;
  busy: boolean;
  onSelectClip: (id: string | null) => void;
  onSelectTrack: (id: string) => void;
  onSeek: (beats: number) => void;
  onMoveClip: (id: string, startBeat: number) => void;
  onTrimClip: (
    id: string,
    trim: { startBeat: number; offsetSec: number; durationSec: number }
  ) => void;
  onImport: () => void;
  onAddTrack: (kind: TrackKind) => void;
  onSplit: () => void;
  onDuplicate: () => void;
  onDeleteClip: () => void;
  canSplit: boolean;
  onDropFiles: (paths: string[], trackId: string | null, beat: number) => void;
};

function hexA(hex: string, alpha: number): string {
  const value = hex.replace("#", "");
  const r = parseInt(value.slice(0, 2), 16);
  const g = parseInt(value.slice(2, 4), 16);
  const b = parseInt(value.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export default function Arrangement({
  project,
  transport,
  pxPerBeat,
  setPxPerBeat,
  snap,
  setSnap,
  selectedClip,
  selectedTrack,
  busy,
  onSelectClip,
  onSelectTrack,
  onSeek,
  onMoveClip,
  onTrimClip,
  onImport,
  onAddTrack,
  onSplit,
  onDuplicate,
  onDeleteClip,
  canSplit,
  onDropFiles,
}: Props) {
  const scroller = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<Drag | null>(null);
  const [drag, setDrag] = useState<{
    id: string;
    start: number;
    offset: number;
    duration: number;
  } | null>(null);

  const tempo = project.tempo;
  const secPerBeat = 60 / tempo;
  const endBeat = Math.max(64, Math.ceil((projectEndBeat(project) + 16) / BEATS_PER_BAR) * BEATS_PER_BAR);
  const bars = Math.ceil(endBeat / BEATS_PER_BAR);
  const contentWidth = endBeat * pxPerBeat;
  const playheadBeat = transport?.beats ?? 0;
  const playheadX = playheadBeat * pxPerBeat;

  // keep the playhead on screen while the transport runs
  useEffect(() => {
    const el = scroller.current;
    if (!el || !transport?.playing) return;
    if (playheadX < el.scrollLeft + 40 || playheadX > el.scrollLeft + el.clientWidth - 80) {
      el.scrollLeft = Math.max(0, playheadX - el.clientWidth * 0.3);
    }
  }, [playheadX, transport?.playing]);


  // Files dragged in from the file manager. Tauri's own drag-drop events are
  // used because the webview swallows HTML5 drops. The drop point decides the
  // lane and the beat; a drop outside any lane gets a new audio track.
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let cancelled = false;
    getCurrentWebview()
      .onDragDropEvent((event) => {
        const payload = event.payload;
        if (payload.type !== "drop") return;
        if (payload.paths.length === 0) return;
        const el = scroller.current;
        if (!el) return;
        const scale = window.devicePixelRatio || 1;
        const x = payload.position.x / scale;
        const y = payload.position.y / scale;
        const rect = el.getBoundingClientRect();
        const lanes = Array.from(el.querySelectorAll<HTMLElement>(".lane"));
        let target: string | null = null;
        lanes.forEach((lane, index) => {
          const laneRect = lane.getBoundingClientRect();
          if (y >= laneRect.top && y <= laneRect.bottom) {
            target = project.tracks[index]?.id ?? null;
          }
        });
        const rawBeat = (x - rect.left + el.scrollLeft) / pxPerBeat;
        const beat = rawBeat < 0 ? 0 : rawBeat;
        onDropFiles(payload.paths, target, snapBeat(beat, snap));
      })
      .then((fn) => {
        if (cancelled) fn();
        else unlisten = fn;
      })
      .catch((e) => console.error("drag and drop unavailable", e));
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, [onDropFiles, project.tracks, pxPerBeat, snap]);

  const beatAt = (clientX: number): number => {
    const el = scroller.current;
    if (!el) return 0;
    const rect = el.getBoundingClientRect();
    return Math.max(0, (clientX - rect.left + el.scrollLeft) / pxPerBeat);
  };

  const onPointerMove = useCallback(
    (event: PointerEvent) => {
      const state = dragRef.current;
      if (!state) return;
      const deltaBeats = (event.clientX - state.startX) / pxPerBeat;

      if (state.mode === "move") {
        setDrag({
          id: state.id,
          start: snapBeat(state.start + deltaBeats, snap),
          offset: state.offset,
          duration: state.duration,
        });
      } else if (state.mode === "trim-start") {
        const maxStart = state.start + state.duration / secPerBeat - 0.25;
        const start = Math.min(Math.max(0, snapBeat(state.start + deltaBeats, snap)), maxStart);
        const shift = (start - state.start) * secPerBeat;
        setDrag({
          id: state.id,
          start,
          offset: Math.max(0, state.offset + shift),
          duration: Math.max(0.05, state.duration - shift),
        });
      } else {
        const duration = Math.max(0.05, state.duration + deltaBeats * secPerBeat);
        setDrag({ id: state.id, start: state.start, offset: state.offset, duration });
      }
    },
    [pxPerBeat, snap, secPerBeat]
  );

  const onPointerUp = useCallback(() => {
    const state = dragRef.current;
    dragRef.current = null;
    window.removeEventListener("pointermove", onPointerMove);
    window.removeEventListener("pointerup", onPointerUp);
    setDrag((preview) => {
      if (state && preview && preview.id === state.id) {
        if (state.mode === "move") {
          onMoveClip(state.id, preview.start);
        } else {
          onTrimClip(state.id, {
            startBeat: preview.start,
            offsetSec: preview.offset,
            durationSec: preview.duration,
          });
        }
      }
      return null;
    });
  }, [onMoveClip, onTrimClip, onPointerMove]);

  const beginDrag = (event: React.PointerEvent, clip: Clip, track: Track) => {
    event.stopPropagation();
    onSelectClip(clip.id);
    onSelectTrack(track.id);
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
    const x = event.clientX - rect.left;
    const mode: Drag["mode"] = x < 8 ? "trim-start" : x > rect.width - 8 ? "trim-end" : "move";
    dragRef.current = {
      id: clip.id,
      mode,
      startX: event.clientX,
      start: clip.start_beat,
      offset: clip.source_offset_sec,
      duration: clip.duration_sec,
    };
    setDrag({ id: clip.id, start: clip.start_beat, offset: clip.source_offset_sec, duration: clip.duration_sec });
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
  };

  return (
    <section className="arrangement">
      <div className="arr-toolbar">
        <button className="btn small" onClick={onImport} disabled={busy} title="Import an audio file onto the selected track">
          <UploadSimple size={14} weight="regular" /> Import
        </button>
        <button className="btn small" onClick={() => onAddTrack("audio")} title="Add an audio track">
          + Audio
        </button>
        <button className="btn small" onClick={() => onAddTrack("instrument")} title="Add an instrument (MIDI) track">
          + MIDI
        </button>
        <span className="tool-sep" />
        <button
          className="btn small"
          onClick={onSplit}
          disabled={!canSplit}
          title="Split the selected clip at the playhead"
        >
          Split
        </button>
        <button className="btn small" onClick={onDuplicate} disabled={!selectedClip} title="Duplicate the selected clip">
          Duplicate
        </button>
        <button className="btn small" onClick={onDeleteClip} disabled={!selectedClip} title="Delete the selected clip">
          Delete
        </button>
        <span className="tool-sep" />
        <span className="snap">
          snap
          <button
            className="snap-btn"
            onClick={() => setSnap(snap === "bar" ? "beat" : snap === "beat" ? "off" : "bar")}
            title="Snap: click to cycle bar / beat / off"
          >
            {snap}
          </button>
        </span>
        <span className="tool-spacer" />
        <button className="btn small" onClick={() => setPxPerBeat(Math.max(8, pxPerBeat / 1.3))} title="Zoom out">
          <Minus size={14} weight="regular" />
        </button>
        <span className="zoom-label mono">{Math.round(pxPerBeat)} px/beat</span>
        <button className="btn small" onClick={() => setPxPerBeat(Math.min(400, pxPerBeat * 1.3))} title="Zoom in">
          <Plus size={14} weight="regular" />
        </button>
      </div>

      <div className="arr-scroll" ref={scroller}>
        <div className="arr-content" style={{ width: contentWidth }}>
          <div
            className="arr-ruler"
            onPointerDown={(event) => onSeek(snapBeat(beatAt(event.clientX), snap))}
            title="Click to move the playhead"
          >
            {Array.from({ length: bars }, (_, index) => (
              <div className="arr-bar" key={index} style={{ width: BEATS_PER_BAR * pxPerBeat }}>
                <span className="arr-bar-label mono">{index + 1}</span>
                {pxPerBeat > 26 &&
                  [1, 2, 3].map((beat) => (
                    <span
                      className="arr-beat-tick"
                      key={beat}
                      style={{ left: beat * pxPerBeat }}
                    />
                  ))}
              </div>
            ))}
            <div className="arr-marker" style={{ left: playheadX }} />
          </div>

          <div className="arr-lanes" style={{ "--beat-width": `${pxPerBeat * 4}px` } as React.CSSProperties}>
            {project.tracks.length === 0 && (
              <div className="arr-empty">
                <p className="empty-note">No tracks yet.</p>
                <p className="empty-sub">
                  Add an audio track, then import a file or drag one onto the timeline.
                </p>
              </div>
            )}
            {project.tracks.map((track) => (
              <div
                key={track.id}
                className={`lane${selectedTrack === track.id ? " selected" : ""}${
                  track.muted ? " muted" : ""
                }`}
                style={{ height: track.height }}
                onPointerDown={(event) => {
                  onSelectTrack(track.id);
                  onSeek(snapBeat(beatAt(event.clientX), snap));
                }}
              >
                {project.clips
                  .filter((clip) => clip.track_id === track.id)
                  .map((clip) => {
                    const live = drag && drag.id === clip.id ? drag : null;
                    const start = live ? live.start : clip.start_beat;
                    const offset = live ? live.offset : clip.source_offset_sec;
                    const duration = live ? live.duration : clip.duration_sec;
                    const width = Math.max(10, (duration / secPerBeat) * pxPerBeat);
                    const asset = project.media.find((item) => item.id === clip.media_id);
                    return (
                      <div
                        key={clip.id}
                        className={`clip${selectedClip === clip.id ? " selected" : ""}${
                          asset?.missing ? " missing" : asset?.changed ? " changed" : ""
                        }`}
                        style={{
                          left: start * pxPerBeat,
                          width,
                          height: track.height - 12,
                          borderColor: track.color,
                          background: hexA(track.color, 0.16),
                        }}
                        onPointerDown={(event) => beginDrag(event, clip, track)}
                        title={`${clip.name} — drag to move, edges to trim`}
                      >
                        <Waveform
                          asset={asset}
                          clip={{ ...clip, source_offset_sec: offset, duration_sec: duration }}
                          width={width}
                          height={track.height - 32}
                          color={track.color}
                        />
                        <span className="clip-name">{clip.name}</span>
                        {asset?.missing && <span className="clip-state">sample missing</span>}
                        {!asset?.missing && asset?.changed && (
                          <span className="clip-state">sample changed</span>
                        )}
                        <span className="clip-handle left" />
                        <span className="clip-handle right" />
                      </div>
                    );
                  })}
              </div>
            ))}
          </div>

          <div className="arr-playhead" style={{ left: playheadX }} />
        </div>
      </div>
    </section>
  );
}
