import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Magnet, Minus, Plus } from "@phosphor-icons/react";
import { STEP_WEIGHT, stateWeight } from "../lib/icons";
import type { Clip, Note, SnapMode, Track } from "../lib/types";
import { beatsPerBar, clipLengthBeats, newId, noteName, snapStep } from "../lib/types";

type Props = {
  clip: Clip;
  track: Track;
  tempo: number;
  /** The project meter, so a bar line falls where the project says it does. */
  timeSig?: [number, number];
  pxPerBeat: number;
  snap: SnapMode;
  grid: SnapMode;
  onToggleSnap: () => void;
  onCycleSnap: () => void;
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

/** The piano roll's own grid: finer than the arrangement's, so a click lands
 * on a free step instead of inside the note just written. */
const SNAP_ORDER: SnapMode[] = ["half", "beat", "bar"];
const SNAP_LABEL: Record<SnapMode, string> = {
  half: "1/16",
  beat: "1/8",
  bar: "1/4",
  off: "off",
};

function nextSnap(mode: SnapMode): SnapMode {
  const at = SNAP_ORDER.indexOf(mode);
  return SNAP_ORDER[(at + 1) % SNAP_ORDER.length];
}

export default function PianoRoll({
  clip,
  track,
  tempo,
  timeSig,
  playheadBeat,
  onNotes,
}: Props) {
  const notes = useMemo(() => clip.notes ?? [], [clip.notes]);
  const clipBeats = Math.max(1, clipLengthBeats(clip, tempo));
  // The editor keeps its own grid, at a sixteenth by default. It starts there
  // rather than following the arrangement, where a bar of snap would make
  // every click inside that bar land on the note already there.
  const [snapMode, setSnapMode] = useState<SnapMode>("half");
  const step = snapStep(snapMode);
  // The editor has its own scale: a short pattern opens filling the whole
  // dock, and the +/- buttons zoom from there. It does not follow the
  // arrangement, where four beats can be 60 pixels wide.
  const [viewWidth, setViewWidth] = useState(0);
  const [zoom, setZoom] = useState<number | null>(null);
  const fitZoom = Math.max(
    24,
    Math.min(400, ((viewWidth || 900) - KEYS_W - 12) / clipBeats)
  );
  const pxPerBeat = zoom ?? fitZoom;
  const clipWidth = clipBeats * pxPerBeat;
  const gridWidth = Math.max(clipWidth, viewWidth - KEYS_W, 320);
  const gridBeats = Math.max(clipBeats, gridWidth / pxPerBeat);


  const [preview, setPreviewState] = useState<Note | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  /** Pull notes onto the grid: the selected one, or all of them when none
   *  is selected. Starts land on a step and lengths become whole steps, so a
   *  note never ends inside the grid. */
  const quantize = useCallback(() => {
    const stepBeats = snapStep(snapMode) || 0.25;
    const only = selected;
    const next = notes.map((note) => {
      if (only && note.id !== only) return note;
      return {
        ...note,
        start: Math.max(0, Math.round(note.start / stepBeats) * stepBeats),
        length: Math.max(stepBeats, Math.round(note.length / stepBeats) * stepBeats),
      };
    });
    if (next.some((note, index) => note.start !== notes[index].start || note.length !== notes[index].length)) {
      onNotes(next);
    }
  }, [notes, onNotes, selected, snapMode]);

  const dragRef = useRef<DragState | null>(null);
  const gridRef = useRef<HTMLDivElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  // The note list and the note under the pointer are also kept in refs: a
  // gesture ends on a window event, and that handler must see the notes as
  // they are now, not as they were when the press started.
  const notesRef = useRef<Note[]>(notes);
  const previewRef = useRef<Note | null>(null);
  const setPreview = useCallback((note: Note | null) => {
    previewRef.current = note;
    setPreviewState(note);
  }, []);
  useEffect(() => {
    notesRef.current = notes;
  }, [notes]);
  useEffect(() => {
    setZoom(null);
  }, [clip.id]);

  // open with middle C in view rather than the very top of the range
  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = (HIGH - 76) * ROW_H;
  }, [clip.id]);

  // the editor always fills the dock: the grid is as wide as the clip or the
  // window, whichever is longer, so there is never dead space to the right
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const measure = () => setViewWidth(el.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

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

  // The gesture handlers must keep the same identity for the whole gesture.
  // They are added to the window on press and removed on release, and the
  // effect below tears them down whenever one of them changes: if the commit
  // callback changed identity mid-gesture (the parent re-renders on every
  // playhead tick, and onNotes is a fresh arrow there), the release was
  // swallowed and the note you drew never reached the clip. So the values the
  // handlers read live in a ref and the handlers themselves never change.
  const live = useRef({ pxPerBeat, clipBeats, snapTo, step, commit });
  useEffect(() => {
    live.current = { pxPerBeat, clipBeats, snapTo, step, commit };
  }, [pxPerBeat, clipBeats, snapTo, step, commit]);

  const onPointerMove = useCallback((event: PointerEvent) => {
    const state = dragRef.current;
    if (!state) return;
    const { pxPerBeat, clipBeats, snapTo, step } = live.current;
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
  }, [setPreview]);

  const onPointerUp = useCallback(() => {
    const state = dragRef.current;
    const current = previewRef.current;
    dragRef.current = null;
    window.removeEventListener("pointermove", onPointerMove);
    window.removeEventListener("pointerup", onPointerUp);
    window.removeEventListener("pointercancel", onPointerUp);
    if (state && current && current.id === state.id) {
      const base = notesRef.current;
      const next = base.some((note) => note.id === current.id)
        ? base.map((note) => (note.id === current.id ? current : note))
        : [...base, current];
      // keep the ref in step so a second press straight after sees this note
      notesRef.current = next;
      live.current.commit(next);
    }
    setPreview(null);
  }, [onPointerMove, setPreview]);

  useEffect(() => {
    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerUp);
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
    window.addEventListener("pointercancel", onPointerUp);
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
    // past the end of the clip is not part of the pattern
    if (beatAt(event.clientX) >= clipBeats) return;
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
    window.addEventListener("pointercancel", onPointerUp);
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

  const bpb = beatsPerBar(timeSig);
  const bars = Math.ceil(clipBeats / bpb);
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
        <button
          className="abtn"
          onClick={quantize}
          disabled={notes.length === 0}
          title={
            selected
              ? `Quantize the selected note to the ${SNAP_LABEL[snapMode === "off" ? "half" : snapMode]} grid`
              : `Quantize every note in this clip to the ${SNAP_LABEL[snapMode === "off" ? "half" : snapMode]} grid`
          }
        >
          <span>QUANTIZE</span>
        </button>
        <button
          className={`abtn magnet${snapMode !== "off" ? " on" : ""}`}
          onClick={() => setSnapMode(snapMode === "off" ? "half" : "off")}
          title={
            snapMode === "off"
              ? "Magnet off: notes move freely"
              : `Magnet on: notes snap to the ${SNAP_LABEL[snapMode]} grid`
          }
        >
          <Magnet size={11} weight={stateWeight(snapMode !== "off")} />
        </button>
        <button
          className={`abtn snapunit${snapMode === "off" ? " dim" : ""}`}
          onClick={() => setSnapMode(nextSnap(snapMode))}
          title={`Snap grid: ${SNAP_LABEL[snapMode]} - click to cycle 1/16, 1/8, 1/4`}
        >
          <span className="mono">{SNAP_LABEL[snapMode]}</span>
        </button>
        <span className="proll-zoom">
          <button
            className="abtn"
            onClick={() => setZoom(Math.max(8, pxPerBeat / 1.3))}
            title="Zoom out"
          >
            <Minus size={10} weight={STEP_WEIGHT} />
          </button>
          <span className="num">{Math.round(pxPerBeat)} px/beat</span>
          <button
            className="abtn"
            onClick={() => setZoom(Math.min(400, pxPerBeat * 1.3))}
            title="Zoom in"
          >
            <Plus size={10} weight={STEP_WEIGHT} />
          </button>
          <button className="abtn" onClick={() => setZoom(null)} title="Fit the clip to the editor">
            FIT
          </button>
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

            {Array.from({ length: Math.ceil(gridBeats) }, (_, beat) => (
              <i
                key={`beat-${beat}`}
                className="proll-beat"
                style={{ left: beat * pxPerBeat }}
              />
            ))}

            {Array.from({ length: bars }, (_, bar) => (
              <i
                key={`bar-${bar}`}
                className="proll-beat bar"
                style={{ left: bar * bpb * pxPerBeat }}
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

            {gridWidth > clipWidth && (
              <div
                className="proll-past"
                style={{ left: clipWidth, width: gridWidth - clipWidth }}
              />
            )}

            {showPlayhead && (
              <div className="proll-playhead" style={{ left: playheadInClip * pxPerBeat }} />
            )}

            {notes.length === 0 && !preview && (
              <div className="proll-empty" style={{ width: clipWidth }}>
                Click anywhere in the grid to write the first note
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
