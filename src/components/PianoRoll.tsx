import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Clip, Note, SnapMode, Track } from "../lib/types";
import { BEATS_PER_BAR, clipLengthBeats, newId, noteName, snapStep } from "../lib/types";

type Props = {
  clip: Clip;
  track: Track;
  tempo: number;
  pxPerBeat: number;
  snap: SnapMode;
  /** Absolute playhead position, in project beats. */
  playheadBeat: number;
  onNotes: (notes: Note[]) => void;
};

const ROW_H = 15;
const LOW = 36; // C2
const HIGH = 84; // C6
const ROWS = HIGH - LOW + 1;
const BLACK = [1, 3, 6, 8, 10];
const KEYS_W = 52;

type DragMode = "move" | "resize";

type DragState = {
  mode: DragMode;
  id: string;
  startX: number;
  startY: number;
  origin: Note;
};

function isBlack(pitch: number): boolean {
  return BLACK.includes(((pitch % 12) + 12) % 12);
}

export default function PianoRoll({
  clip,
  track,
  tempo,
  pxPerBeat,
  snap,
  playheadBeat,
  onNotes,
}: Props) {
  const notes = useMemo(() => clip.notes ?? [], [clip.notes]);
  const clipBeats = Math.max(1, clipLengthBeats(clip, tempo));
  const step = snapStep(snap);

  const [preview, setPreview] = useState<Note | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const dragRef = useRef<DragState | null>(null);
  const gridRef = useRef<HTMLDivElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  // open with middle C in view rather than the very top of the range
  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = (HIGH - 76) * ROW_H;
  }, [clip.id]);

  const snapTo = useCallback(
    (value: number) => (step > 0 ? Math.round(value / step) * step : value),
    [step]
  );

  const commit = useCallback(
    (next: Note[]) => {
      onNotes(next.sort((a, b) => a.start - b.start));
    },
    [onNotes]
  );

  const onPointerMove = useCallback(
    (event: PointerEvent) => {
      const state = dragRef.current;
      if (!state) return;
      const deltaBeats = (event.clientX - state.startX) / pxPerBeat;
      const deltaRows = Math.round((event.clientY - state.startY) / ROW_H);
      const origin = state.origin;
      if (state.mode === "move") {
        const start = Math.max(0, Math.min(clipBeats - origin.length, snapTo(origin.start + deltaBeats)));
        const pitch = Math.max(LOW, Math.min(HIGH, origin.pitch - deltaRows));
        setPreview({ ...origin, start, pitch });
      } else {
        const end = snapTo(origin.start + origin.length + deltaBeats);
        const length = Math.max(step > 0 ? step : 0.125, Math.min(clipBeats - origin.start, end - origin.start));
        setPreview({ ...origin, length });
      }
    },
    [clipBeats, pxPerBeat, snapTo, step]
  );

  const onPointerUp = useCallback(() => {
    const state = dragRef.current;
    dragRef.current = null;
    window.removeEventListener("pointermove", onPointerMove);
    window.removeEventListener("pointerup", onPointerUp);
    setPreview((current) => {
      if (state && current && current.id === state.id) {
        const next = notes.some((note) => note.id === current.id)
          ? notes.map((note) => (note.id === current.id ? current : note))
          : [...notes, current];
        commit(next);
      }
      return null;
    });
  }, [commit, notes, onPointerMove]);

  useEffect(() => {
    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
    };
  }, [onPointerMove, onPointerUp]);

  const beginDrag = (
    event: React.PointerEvent,
    note: Note,
    mode: DragMode
  ) => {
    event.stopPropagation();
    event.preventDefault();
    setSelected(note.id);
    dragRef.current = {
      mode,
      id: note.id,
      startX: event.clientX,
      startY: event.clientY,
      origin: note,
    };
    setPreview(note);
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
  };

  const pitchAt = (clientY: number): number => {
    const rect = gridRef.current?.getBoundingClientRect();
    if (!rect) return 60;
    const row = Math.floor((clientY - rect.top) / ROW_H);
    return Math.max(LOW, Math.min(HIGH, HIGH - row));
  };

  const beatAt = (clientX: number): number => {
    const rect = gridRef.current?.getBoundingClientRect();
    if (!rect) return 0;
    return Math.max(0, Math.min(clipBeats, (clientX - rect.left) / pxPerBeat));
  };

  // A press on empty grid adds a note where you pressed and starts dragging it,
  // so one gesture sets the pitch, the start and the length.
  const addNote = (event: React.PointerEvent) => {
    if (event.button !== 0) return;
    const start = Math.max(0, Math.min(clipBeats - (step || 0.25), snapTo(beatAt(event.clientX))));
    const length = Math.min(step > 0 ? step : 1, clipBeats - start);
    const note: Note = {
      id: newId("note"),
      pitch: pitchAt(event.clientY),
      start,
      length: Math.max(0.125, length),
      velocity: 0.8,
    };
    setSelected(note.id);
    dragRef.current = {
      mode: "move",
      id: note.id,
      startX: event.clientX,
      startY: event.clientY,
      origin: note,
    };
    setPreview(note);
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
  };

  const removeNote = (id: string) => {
    commit(notes.filter((note) => note.id !== id));
    setSelected(null);
  };

  const shown = useMemo(
    () =>
      notes.map((note) => (preview && preview.id === note.id ? preview : note)),
    [notes, preview]
  );
  const ghost = preview && !notes.some((note) => note.id === preview.id) ? preview : null;

  const gridWidth = Math.max(560, clipBeats * pxPerBeat);
  const bars = Math.ceil(clipBeats / BEATS_PER_BAR);
  const playheadInClip = playheadBeat - clip.start_beat;
  const showPlayhead = playheadInClip >= 0 && playheadInClip <= clipBeats;

  return (
    <div className="proll">
      <div className="proll-head">
        <span className="proll-title">{clip.name}</span>
        <span className="proll-meta num">
          {notes.length} note{notes.length === 1 ? "" : "s"} · {bars} bar
          {bars === 1 ? "" : "s"}
        </span>
        <span className="proll-hint">
          Click the grid to add a note · drag to move · drag the right edge to lengthen ·
          double-click or right-click a note to delete
        </span>
      </div>

      <div className="proll-scroll" ref={scrollRef}>
        <div className="proll-inner" style={{ height: ROWS * ROW_H }}>
          <div className="proll-keys" style={{ width: KEYS_W }}>
            {Array.from({ length: ROWS }, (_, index) => {
              const pitch = HIGH - index;
              const black = isBlack(pitch);
              const c = pitch % 12 === 0;
              return (
                <div
                  key={pitch}
                  className={`proll-key${black ? " black" : ""}`}
                  style={{ height: ROW_H, background: black ? undefined : undefined }}
                >
                  {c || black === false ? (
                    <span className="proll-key-name">{c ? noteName(pitch) : ""}</span>
                  ) : null}
                </div>
              );
            })}
          </div>

          <div
            className="proll-grid"
            ref={gridRef}
            style={{ width: gridWidth, height: ROWS * ROW_H }}
            onPointerDown={addNote}
          >
            {Array.from({ length: ROWS }, (_, index) => {
              const pitch = HIGH - index;
              return (
                <div
                  key={`row-${pitch}`}
                  className={`proll-row${isBlack(pitch) ? " black" : ""}${
                    pitch % 12 === 0 ? " octave" : ""
                  }`}
                  style={{ top: index * ROW_H, height: ROW_H }}
                />
              );
            })}

            {Array.from({ length: bars * BEATS_PER_BAR }, (_, beat) => (
              <i
                key={`beat-${beat}`}
                className={`proll-beat${beat % BEATS_PER_BAR === 0 ? " bar" : ""}`}
                style={{ left: beat * pxPerBeat }}
              />
            ))}

            {[...shown, ...(ghost ? [ghost] : [])].map((note) => {
              const top = (HIGH - note.pitch) * ROW_H;
              const left = note.start * pxPerBeat;
              const width = Math.max(6, note.length * pxPerBeat);
              return (
                <div
                  key={note.id}
                  className={`proll-note${selected === note.id ? " sel" : ""}`}
                  style={{
                    top: top + 1,
                    left,
                    width,
                    height: ROW_H - 2,
                    background: track.color,
                  }}
                  title={`${noteName(note.pitch)} · ${note.length.toFixed(2)} beats`}
                  onPointerDown={(event) => {
                    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
                    const edge = event.clientX - rect.left > rect.width - 7;
                    beginDrag(event, note, edge ? "resize" : "move");
                  }}
                  onDoubleClick={(event) => {
                    event.stopPropagation();
                    removeNote(note.id);
                  }}
                  onContextMenu={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    removeNote(note.id);
                  }}
                >
                  <i className="proll-grip" />
                </div>
              );
            })}

            {showPlayhead && (
              <div className="proll-playhead" style={{ left: playheadInClip * pxPerBeat }} />
            )}

            {notes.length === 0 && !preview && (
              <div className="proll-empty">Click anywhere in the grid to write the first note</div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
