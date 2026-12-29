import {
  Fragment,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import type { TransportState } from "../lib/api";
import type {
  AutoParam,
  AutomationPoint,
  TempoChange,
  Clip,
  Project,
  Marker,
  Section,
  SnapMode,
  Track,
} from "../lib/types";
import { beatsPerBar, clipLengthBeats, isMidiClip, projectEndBeat, snapBeat } from "../lib/types";
import { anchorScrollLeft, beatUnderPointer, zoomFromWheel } from "../lib/zoom";
import { onVerticalScroll, publishVerticalScroll } from "../lib/verticalScroll";
import Waveform from "./Waveform";

type Drag = {
  id: string;
  mode: "move" | "trim-start" | "trim-end";
  startX: number;
  start: number;
  /** Where the dragged clip started, before any snapping. */
  originStart: number;
  offset: number;
  duration: number;
  /** The rest of a multi-selection, dragged along with the clip. */
  group?: { id: string; start: number }[];
};

type Props = {
  project: Project;
  transport: TransportState | null;
  pxPerBeat: number;
  snap: SnapMode;
  selectedClip: string | null;
  selectedClips: string[];
  selectedTrack: string | null;
  onSelectClip: (id: string | null, additive?: boolean) => void;
  /** Take a whole set of clips, from a rubber band. */
  onSelectClips: (ids: string[]) => void;
  onSelectTrack: (id: string) => void;
  onSeek: (beats: number) => void;
  /** The loop region, and whether it is running. */
  loop: { on: boolean; start: number; end: number };
  onLoopRegion: (start: number, end: number) => void;
  onMoveClip: (id: string, startBeat: number) => void;
  onTrimClip: (
    id: string,
    trim: { startBeat: number; offsetSec: number; durationSec: number }
  ) => void;
  onDropFiles: (paths: string[], trackId: string | null, beat: number) => void;
  onCreateMidi: (trackId: string, beat: number) => void;
  onClipMenu: (clipId: string, trackId: string, x: number, y: number) => void;
  onZoom: (pxPerBeat: number) => void;
  /** Replace the points of the lane the track is showing. */
  onAutomation: (trackId: string, points: AutomationPoint[]) => void;
  /** Replace the project's tempo changes. */
  onTempoChanges: (changes: TempoChange[]) => void;
  /** Replace the project's markers. */
  markers: Marker[];
  onMarkers: (markers: Marker[]) => void;
  sections: Section[];
  onSections: (sections: Section[]) => void;
  /** Point the lane at another parameter. */
  onAutoParam: (trackId: string, param: AutoParam) => void;
};

/** Which parameter this track's lane is editing. */
function laneParam(track: Track): AutoParam {
  return track.auto_param ?? "gain";
}

/** The points of one lane of a track, if it has any. */
function lanePoints(track: Track, param: AutoParam): AutomationPoint[] {
  return track.automation.find((lane) => lane.param === param)?.points ?? [];
}

/** What the lane is showing, for its buttons and its point labels. */
/** The knobs of each built-in effect, named the way the project file names
 * them, so a lane can drive any of them. */
const FX_KNOBS: Record<string, string[]> = {
  filter: ["cutoff_hz", "resonance", "mix"],
  eq: ["low_db", "mid_db", "high_db"],
  comp: ["threshold_db", "ratio", "attack_ms", "release_ms"],
  dist: ["drive", "tone_hz", "mix"],
  sat: ["drive", "mix"],
  crush: ["bits", "downsample", "mix"],
  chorus: ["rate_hz", "depth", "mix"],
  delay: ["time_ms", "feedback", "mix"],
  reverb: ["decay", "damp", "mix"],
  trem: ["rate_hz", "depth"],
  limiter: ["ceiling_db", "release_ms"],
};

/** Every effect knob on this channel, as lane targets. */
function fxParams(track: Track): AutoParam[] {
  const out: AutoParam[] = [];
  for (const slot of track.fx ?? []) {
    for (const knob of FX_KNOBS[slot.kind] ?? []) {
      out.push(`fx:${slot.kind}:${knob}` as AutoParam);
    }
  }
  return out;
}

/** Where a value sits in the lane: 0 at the bottom, 1 at the top. An effect
 * knob has no fixed range, so its lane is scaled to the points it holds. */
function laneFrac(param: AutoParam, value: number, points: AutomationPoint[]): number {
  if (param.startsWith("fx:")) {
    const values = points.map((point) => point.value);
    const lo = Math.min(...values);
    const hi = Math.max(...values);
    if (hi - lo < 1e-6) return 0.5;
    return (value - lo) / (hi - lo);
  }
  return Math.max(0, Math.min(1, value / 2));
}

function laneLabel(param: AutoParam): string {
  if (param.startsWith("fx:")) {
    const [, kind, knob] = param.split(":");
    return `${kind} ${knob}`;
  }
  if (param === "attack") return "Attack";
  if (param === "release") return "Release";
  return "Volume";
}

function laneValue(param: AutoParam, value: number): string {
  if (param.startsWith("fx:")) return value.toFixed(2);
  return param === "gain" ? `${Math.round(value * 100)}%` : `${value.toFixed(2)} s`;
}

function positionLabel(startBeat: number, timeSig?: [number, number]): string {
  const bar = Math.floor(startBeat / beatsPerBar(timeSig)) + 1;
  const beat = Math.floor((startBeat - (bar - 1) * beatsPerBar(timeSig)) *
    ((timeSig ?? [4, 4])[1] / 4)) + 1;
  return `${bar}.${beat}`;
}

/** The notes of a MIDI clip, drawn small enough to read on the lane. */
function MidiPreview({
  clip,
  lengthBeats,
  width,
  height,
  color,
}: {
  clip: Clip;
  lengthBeats: number;
  width: number;
  height: number;
  color: string;
}) {
  const notes = clip.notes ?? [];
  if (notes.length === 0) {
    return (
      <div className="clip-midi empty" style={{ width, height }}>
        <span>no notes yet</span>
      </div>
    );
  }
  let low = 127;
  let high = 0;
  for (const note of notes) {
    low = Math.min(low, note.pitch);
    high = Math.max(high, note.pitch);
  }
  const span = Math.max(1, high - low);
  return (
    <div className="clip-midi" style={{ width, height }}>
      {notes.map((note) => {
        const top = ((high - note.pitch) / span) * (height - 3);
        const left = (note.start / lengthBeats) * width;
        const w = Math.max(1.5, (note.length / lengthBeats) * width);
        return (
          <i
            key={note.id}
            style={{
              top,
              left,
              width: w,
              height: Math.max(2, Math.min(4, height / (span + 1))),
              background: color,
            }}
          />
        );
      })}
    </div>
  );
}

export default function Arrangement({
  project,
  transport,
  pxPerBeat,
  snap,
  selectedClips,
  selectedTrack,
  onSelectClip,
  onSelectClips,
  onSelectTrack,
  onSeek,
  loop,
  onLoopRegion,
  onMoveClip,
  onTrimClip,
  onDropFiles,
  onCreateMidi,
  onClipMenu,
  onZoom,
  onAutomation,
  onAutoParam,
  onTempoChanges,
  markers,
  onMarkers,
  sections,
  onSections,
}: Props) {
  const scroller = useRef<HTMLDivElement | null>(null);
  // The loop region while it is being dragged out on the ruler.
  const [loopDrag, setLoopDrag] = useState<{ start: number; end: number } | null>(null);
  // The band is drawn while it is being dragged out, and afterwards only when
  // the loop is actually running, so a remembered region does not look active.
  const loopMark = loopDrag ?? (loop.on ? { start: loop.start, end: loop.end } : null);
  const lanesRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<Drag | null>(null);
  const [drag, setDrag] = useState<{
    id: string;
    start: number;
    originStart: number;
    offset: number;
    duration: number;
    group?: { id: string; start: number }[];
  } | null>(null);
  const [band, setBand] = useState<{
    x1: number;
    y1: number;
    x2: number;
    y2: number;
  } | null>(null);
  const [laneHeight, setLaneHeight] = useState(67);
  const [viewWidth, setViewWidth] = useState(0);
  // where the pointer was, in beats, when the wheel zoomed: the bar under the
  // cursor has to stay under it as the scale changes
  const zoomAnchor = useRef<{ beat: number; offset: number } | null>(null);

  const tempo = project.tempo;
  const secPerBeat = 60 / tempo;
  const timeSig = project.time_sig;
  const bpb = beatsPerBar(timeSig);
  const pulses = Math.max(1, (timeSig ?? [4, 4])[0]);
  const pulseBeats = 4 / Math.max(1, (timeSig ?? [4, 4])[1]);
  const barWidth = bpb * pxPerBeat;
  // The grid never stops before the right edge of the view: past the last clip
  // the timeline still reads as a timeline, and the playhead can go there.
  const projectBeats = Math.ceil((projectEndBeat(project) + 8) / bpb) * bpb;
  const visibleBeats = viewWidth > 0 ? viewWidth / pxPerBeat : 0;
  const playheadBeat = transport?.beats ?? 0;
  const endBeat = Math.max(
    16,
    projectBeats,
    Math.ceil((visibleBeats + 2) / bpb) * bpb,
    Math.ceil((playheadBeat + 8) / bpb) * bpb
  );
  const bars = Math.ceil(endBeat / bpb);
  const totalWidth = bars * barWidth;
  const contentWidth = endBeat * pxPerBeat;
  const playheadX = playheadBeat * pxPerBeat;

  // Wheel over the arrangement zooms, anchored at the pointer; shift+wheel
  // scrolls sideways. Native listener so preventDefault actually works.
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const onWheel = (event: WheelEvent) => {
      if (event.shiftKey) {
        el.scrollLeft += event.deltaY || event.deltaX;
        event.preventDefault();
        return;
      }
      const delta = event.deltaY || event.deltaX;
      if (Math.abs(delta) < 0.5) return;
      const rect = el.getBoundingClientRect();
      const offset = event.clientX - rect.left;
      const beat = beatUnderPointer(el.scrollLeft, offset, pxPerBeat);
      const next = zoomFromWheel(pxPerBeat, delta);
      if (Math.abs(next - pxPerBeat) < 0.01) return;
      zoomAnchor.current = { beat, offset };
      onZoom(next);
      event.preventDefault();
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [pxPerBeat, onZoom]);

  // keep the anchored bar under the pointer once the new scale is rendered.
  // Layout effect on purpose: the scroll width has to be the new one before
  // scrollLeft is set, or the browser clamps it to the old, shorter content
  // and the anchor drifts.
  useLayoutEffect(() => {
    const el = scroller.current;
    const anchor = zoomAnchor.current;
    if (!el || !anchor) return;
    zoomAnchor.current = null;
    el.scrollLeft = anchorScrollLeft(anchor.beat, anchor.offset, pxPerBeat);
  }, [pxPerBeat]);

  // the arrangement's own width, so the grid can always fill it
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const measure = () => setViewWidth(el.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // keep the playhead on screen while the transport runs
  useEffect(() => {
    const el = scroller.current;
    if (!el || !transport?.playing) return;
    if (playheadX < el.scrollLeft + 40 || playheadX > el.scrollLeft + el.clientWidth - 80) {
      el.scrollLeft = Math.max(0, playheadX - el.clientWidth * 0.3);
    }
  }, [playheadX, transport?.playing]);

  // lanes and track rows split the same height, so clip geometry follows
  useEffect(() => {
    const el = lanesRef.current;
    if (!el) return;
    const measure = () => {
      const lane = el.querySelector<HTMLElement>(".lane");
      const count = Math.max(1, project.tracks.length);
      const height = lane ? lane.getBoundingClientRect().height : el.clientHeight / count;
      setLaneHeight(Math.max(28, Math.round(height)));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [project.tracks.length]);

  // The lane stack owns the vertical scroll; the track column mirrors it, so a
  // project with more tracks than the window is tall stays reachable.
  useEffect(() => {
    const el = lanesRef.current;
    if (!el) return;
    const apply = (top: number) => {
      if (Math.abs(el.scrollTop - top) > 0.5) el.scrollTop = top;
    };
    const onScroll = () => publishVerticalScroll(el.scrollTop);
    el.addEventListener("scroll", onScroll, { passive: true });
    const stop = onVerticalScroll(apply);
    return () => {
      el.removeEventListener("scroll", onScroll);
      stop();
    };
  }, []);

  const beatAt = (clientX: number): number => {
    const el = scroller.current;
    if (!el) return 0;
    const rect = el.getBoundingClientRect();
    return Math.max(0, (clientX - rect.left + el.scrollLeft) / pxPerBeat);
  };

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
        onDropFiles(payload.paths, target, snapBeat(beat, snap, project.time_sig));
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

  const onPointerMove = useCallback(
    (event: PointerEvent) => {
      const state = dragRef.current;
      if (!state) return;
      const deltaBeats = (event.clientX - state.startX) / pxPerBeat;
      if (state.mode === "move") {
        setDrag({
          id: state.id,
          start: Math.max(0, snapBeat(state.start + deltaBeats, snap, project.time_sig)),
          originStart: state.originStart,
          offset: state.offset,
          duration: state.duration,
          group: state.group,
        });
      } else if (state.mode === "trim-start") {
        const maxStart = state.start + state.duration / secPerBeat - 0.25;
        const start = Math.min(Math.max(0, snapBeat(state.start + deltaBeats, snap, project.time_sig)), maxStart);
        const shift = (start - state.start) * secPerBeat;
        setDrag({
          id: state.id,
          start,
          originStart: state.originStart,
          offset: Math.max(0, state.offset + shift),
          duration: Math.max(0.05, state.duration - shift),
        });
      } else {
        const duration = Math.max(0.05, state.duration + deltaBeats * secPerBeat);
        setDrag({
          id: state.id,
          start: state.start,
          originStart: state.originStart,
          offset: state.offset,
          duration,
        });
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
    const additive = event.shiftKey;
    onSelectClip(clip.id, additive);
    onSelectTrack(track.id);
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
    const x = event.clientX - rect.left;
    const mode: Drag["mode"] = x < 8 ? "trim-start" : x > rect.width - 8 ? "trim-end" : "move";
    // A clip that is already part of a multi-selection takes the whole
    // selection with it; shift-click is just adding to the selection.
    const group =
      !additive && mode === "move" && selectedClips.length > 1 && selectedClips.includes(clip.id)
        ? selectedClips
            .map((id) => project.clips.find((item) => item.id === id))
            .filter((item): item is Clip => Boolean(item))
            .map((item) => ({ id: item.id, start: item.start_beat }))
        : undefined;
    dragRef.current = {
      id: clip.id,
      mode,
      startX: event.clientX,
      start: clip.start_beat,
      originStart: clip.start_beat,
      offset: clip.source_offset_sec,
      duration: clip.duration_sec,
      group,
    };
    setDrag({
      id: clip.id,
      start: clip.start_beat,
      originStart: clip.start_beat,
      offset: clip.source_offset_sec,
      duration: clip.duration_sec,
      group,
    });
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
  };

  // Automation: a click on the lane adds a point, dragging a point moves it,
  // right-click on a point removes it. Points are held in place while dragging
  // and sorted when the drag ends, so the dragged point keeps its identity.
  const autoDragRef = useRef<{ trackId: string; index: number } | null>(null);

  const autoPointAt = (event: React.PointerEvent, element: Element) => {
    const rect = element.getBoundingClientRect();
    const beat = Math.max(0, (event.clientX - rect.left) / pxPerBeat);
    const value = Math.max(0, Math.min(2, 2 * (1 - (event.clientY - rect.top) / rect.height)));
    return { beat: snapBeat(beat, snap, project.time_sig), value: Math.round(value * 100) / 100 };
  };

  /** The tempo changes on the timeline, in beat order. */
  const tempoChanges: TempoChange[] = project.tempo_changes ?? [];
  const TEMPO_MIN = 40;
  const TEMPO_MAX = 200;

  /** The beat a pointer is over on the tempo lane. */
  const tempoBeatAt = (clientX: number, element: Element) => {
    const rect = element.getBoundingClientRect();
    return snapBeat(
      Math.max(0, (clientX - rect.left) / pxPerBeat),
      snap,
      project.time_sig
    );
  };

  /** The tempo a pointer's height asks for: the lane runs 40 bpm at the
   * bottom to 200 at the top. */
  const tempoValueAt = (clientY: number, element: Element) => {
    const rect = element.getBoundingClientRect();
    const frac = 1 - Math.max(0, Math.min(1, (clientY - rect.top) / rect.height));
    return Math.round(TEMPO_MIN + frac * (TEMPO_MAX - TEMPO_MIN));
  };

  const tempoDragRef = useRef<number | null>(null);

  /** A click on empty lane adds a change; a click on a point starts a drag. */
  const addTempoPoint = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    if ((event.target as HTMLElement).closest(".tempo-point")) return;
    const beat = tempoBeatAt(event.clientX, event.currentTarget);
    const bpm = tempoValueAt(event.clientY, event.currentTarget);
    const next = tempoChanges
      .filter((change) => Math.abs(change.beat - beat) > 0.01)
      .concat([{ beat, bpm }])
      .sort((a, b) => a.beat - b.beat);
    onTempoChanges(next);
  };

  const beginTempoDrag = (event: React.PointerEvent<HTMLDivElement>, index: number) => {
    event.stopPropagation();
    if (event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    tempoDragRef.current = index;
  };

  const moveTempoDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    const index = tempoDragRef.current;
    const lane = event.currentTarget.parentElement;
    if (index === null || !lane) return;
    const next = tempoChanges.slice();
    if (!next[index]) return;
    next[index] = {
      beat: tempoBeatAt(event.clientX, lane),
      bpm: tempoValueAt(event.clientY, lane),
    };
    onTempoChanges(next);
  };

  const endTempoDrag = () => {
    if (tempoDragRef.current === null) return;
    tempoDragRef.current = null;
    onTempoChanges(tempoChanges.slice().sort((a, b) => a.beat - b.beat));
  };

  const removeTempoPoint = (event: React.MouseEvent, index: number) => {
    event.preventDefault();
    event.stopPropagation();
    onTempoChanges(tempoChanges.filter((_, position) => position !== index));
  };

  const [editingMarker, setEditingMarker] = useState<number | null>(null);
  const [markerDraft, setMarkerDraft] = useState("");
  const markerDragRef = useRef<number | null>(null);

  /** A click on the marker lane adds a marker there; a click on one drags it. */
  const addMarker = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    if ((event.target as HTMLElement).closest(".marker-point")) return;
    const beat = snapBeat(beatAt(event.clientX), snap, project.time_sig);
    const name = `Marker ${markers.length + 1}`;
    onMarkers([...markers, { beat, name }].sort((a, b) => a.beat - b.beat));
  };

  const beginMarkerDrag = (event: React.PointerEvent<HTMLDivElement>, index: number) => {
    event.stopPropagation();
    if (event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    markerDragRef.current = index;
  };

  const moveMarkerDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    const index = markerDragRef.current;
    if (index === null) return;
    const next = markers.slice();
    if (!next[index]) return;
    next[index] = { ...next[index], beat: snapBeat(beatAt(event.clientX), snap, project.time_sig) };
    onMarkers(next);
  };

  const endMarkerDrag = () => {
    if (markerDragRef.current === null) return;
    markerDragRef.current = null;
    onMarkers(markers.slice().sort((a, b) => a.beat - b.beat));
  };

  const removeMarker = (event: React.MouseEvent, index: number) => {
    event.preventDefault();
    event.stopPropagation();
    onMarkers(markers.filter((_, position) => position !== index));
  };

  const renameMarker = (index: number) => {
    const name = markerDraft.trim();
    if (name) {
      const next = markers.slice();
      next[index] = { ...next[index], name };
      onMarkers(next);
    }
    setEditingMarker(null);
  };

  const [editingSection, setEditingSection] = useState<number | null>(null);
  const [sectionDraftName, setSectionDraftName] = useState("");
  const [sectionDraft, setSectionDraft] = useState<{ start: number; end: number } | null>(null);
  const sectionDrawRef = useRef<{ start: number } | null>(null);
  const sectionMoveRef = useRef<{ index: number; from: number; start: number; end: number } | null>(
    null
  );

  /** Drag on empty section lane draws a range; the range is kept on release. */
  const beginSection = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    if ((event.target as HTMLElement).closest(".section-block")) return;
    const beat = snapBeat(beatAt(event.clientX), snap, project.time_sig);
    sectionDrawRef.current = { start: beat };
    setSectionDraft({ start: beat, end: beat });
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const drawSection = (event: React.PointerEvent<HTMLDivElement>) => {
    const beat = snapBeat(beatAt(event.clientX), snap, project.time_sig);
    const move = sectionMoveRef.current;
    if (move) {
      const shift = beat - move.from;
      const next = sections.slice();
      if (!next[move.index]) return;
      next[move.index] = {
        ...next[move.index],
        start: Math.max(0, move.start + shift),
        end: Math.max(0.5, move.end + shift),
      };
      onSections(next);
      return;
    }
    const draw = sectionDrawRef.current;
    if (!draw) return;
    setSectionDraft({ start: Math.min(draw.start, beat), end: Math.max(draw.start, beat) });
  };

  const endSection = () => {
    const draw = sectionDrawRef.current;
    const draft = sectionDraft;
    sectionDrawRef.current = null;
    sectionMoveRef.current = null;
    if (draw && draft && draft.end - draft.start >= 0.5) {
      const name = `Section ${sections.length + 1}`;
      onSections([...sections, { ...draft, name }].sort((a, b) => a.start - b.start));
    }
    setSectionDraft(null);
  };

  const beginSectionMove = (event: React.PointerEvent<HTMLDivElement>, index: number) => {
    event.stopPropagation();
    if (event.button !== 0) return;
    const section = sections[index];
    if (!section) return;
    sectionMoveRef.current = {
      index,
      from: snapBeat(beatAt(event.clientX), snap, project.time_sig),
      start: section.start,
      end: section.end,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const removeSection = (event: React.MouseEvent, index: number) => {
    event.preventDefault();
    event.stopPropagation();
    onSections(sections.filter((_, position) => position !== index));
  };

  const renameSection = (index: number) => {
    const name = sectionDraftName.trim();
    if (name) {
      const next = sections.slice();
      next[index] = { ...next[index], name };
      onSections(next);
    }
    setEditingSection(null);
  };

  const addAutoPoint = (event: React.PointerEvent<HTMLDivElement>, track: Track) => {
    // Only a left click adds a point; the right button removes one.
    if (event.button !== 0) return;
    const point = autoPointAt(event, event.currentTarget);
    const points = [...lanePoints(track, laneParam(track)), point].sort(
      (a, b) => a.beat - b.beat
    );
    onAutomation(track.id, points);
  };

  const beginAutoDrag = (
    event: React.PointerEvent<HTMLDivElement>,
    track: Track,
    index: number
  ) => {
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    autoDragRef.current = { trackId: track.id, index };
  };

  const moveAutoDrag = (event: React.PointerEvent<HTMLDivElement>, track: Track) => {
    const drag = autoDragRef.current;
    const lane = event.currentTarget.parentElement;
    if (!drag || drag.trackId !== track.id || !lane) return;
    const point = autoPointAt(event, lane);
    const points = lanePoints(track, laneParam(track)).slice();
    points[drag.index] = point;
    onAutomation(track.id, points);
  };

  const endAutoDrag = (track: Track) => {
    if (!autoDragRef.current) return;
    autoDragRef.current = null;
    onAutomation(
      track.id,
      lanePoints(track, laneParam(track))
        .slice()
        .sort((a, b) => a.beat - b.beat)
    );
  };

  const removeAutoPoint = (event: React.MouseEvent, track: Track, index: number) => {
    event.preventDefault();
    event.stopPropagation();
    const points = lanePoints(track, laneParam(track)).filter(
      (_, position) => position !== index
    );
    onAutomation(track.id, points);
  };

  /** Right-click anywhere on the lane removes the point under the cursor. */
  const removeNearestPoint = (event: React.MouseEvent<HTMLDivElement>, track: Track) => {
    event.preventDefault();
    event.stopPropagation();
    const rect = event.currentTarget.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;
    const points = lanePoints(track, laneParam(track));
    let best = -1;
    let bestDistance = 14;
    points.forEach((point, index) => {
      const dx = point.beat * pxPerBeat - x;
      const dy = (1 - point.value / 2) * rect.height - y;
      const distance = Math.hypot(dx, dy);
      if (distance < bestDistance) {
        bestDistance = distance;
        best = index;
      }
    });
    if (best >= 0) {
      onAutomation(
        track.id,
        points.filter((_, position) => position !== best)
      );
    }
  };

  const clipHeight = Math.max(24, laneHeight - 12);
  const waveHeight = Math.max(10, clipHeight - 22);

  return (
    <section className="arrangement">
      <div
        className="arr-scroll"
        ref={scroller}
        data-arrangement-scroll=""
        data-px-per-beat={pxPerBeat}
      >
        <div className="arr-content" style={{ width: contentWidth }}>
          <div
            className="ruler"
            onPointerDown={(event) => {
              // Alt-drag draws the loop region; a plain click still moves the playhead.
              if (event.altKey) {
                const from = snapBeat(beatAt(event.clientX), snap, project.time_sig);
                setLoopDrag({ start: from, end: from });
                const move = (ev: PointerEvent) =>
                  setLoopDrag({ start: from, end: snapBeat(beatAt(ev.clientX), snap, project.time_sig) });
                const up = (ev: PointerEvent) => {
                  window.removeEventListener("pointermove", move);
                  window.removeEventListener("pointerup", up);
                  setLoopDrag(null);
                  const to = snapBeat(beatAt(ev.clientX), snap, project.time_sig);
                  const low = Math.min(from, to);
                  const high = Math.max(from, to);
                  if (high > low + 0.01) onLoopRegion(low, high);
                };
                window.addEventListener("pointermove", move);
                window.addEventListener("pointerup", up);
                return;
              }
              onSeek(snapBeat(beatAt(event.clientX), snap, project.time_sig));
            }}
            title="Click to move the playhead · Alt-drag to set the loop region"
          >
            {loopMark && (
              <div
                className={`r-loop${loop.on ? " on" : ""}`}
                style={{
                  left: loopMark.start * pxPerBeat,
                  width: Math.max(2, (loopMark.end - loopMark.start) * pxPerBeat),
                }}
              />
            )}
            {Array.from({ length: bars }, (_, index) => (
              <Fragment key={index}>
                <i className="r-tick" style={{ left: index * barWidth }} />
                <span className="r-num num" style={{ left: index * barWidth + 6 }}>
                  {String(index + 1).padStart(2, "0")}
                </span>
              </Fragment>
            ))}
          </div>

          <div className="lanes" ref={lanesRef}>
            <div
              className="tempo-lane marker-lane"
              onPointerDown={addMarker}
              onContextMenu={(event) => event.preventDefault()}
              title="Click to add a marker · drag it to move it · double-click to rename · right-click to remove it"
            >
              <span className="tempo-lane-name">MARKERS</span>
              {markers.map((marker, index) => (
                <div
                  key={`${marker.beat}-${index}`}
                  className="marker-point"
                  style={{ left: marker.beat * pxPerBeat }}
                  onPointerDown={(event) => beginMarkerDrag(event, index)}
                  onPointerMove={moveMarkerDrag}
                  onPointerUp={endMarkerDrag}
                  onDoubleClick={(event) => {
                    event.stopPropagation();
                    setEditingMarker(index);
                    setMarkerDraft(marker.name);
                  }}
                  onContextMenu={(event) => removeMarker(event, index)}
                  title={`${marker.name} at bar ${
                    Math.floor(marker.beat / beatsPerBar(project.time_sig)) + 1
                  } · drag to move · double-click to rename · right-click to remove`}
                >
                  {editingMarker === index ? (
                    <input
                      autoFocus
                      value={markerDraft}
                      onChange={(event) => setMarkerDraft(event.target.value)}
                      onBlur={() => renameMarker(index)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter") renameMarker(index);
                        if (event.key === "Escape") setEditingMarker(null);
                      }}
                    />
                  ) : (
                    <b>{marker.name}</b>
                  )}
                </div>
              ))}
            </div>
            <div
              className="tempo-lane section-lane"
              onPointerDown={beginSection}
              onPointerMove={drawSection}
              onPointerUp={endSection}
              onPointerCancel={endSection}
              onContextMenu={(event) => event.preventDefault()}
              title="Drag to mark a section · drag a section to move it · double-click to rename · right-click to remove"
            >
              <span className="tempo-lane-name">SECTIONS</span>
              {sectionDraft && (
                <div
                  className="section-block"
                  style={{
                    left: sectionDraft.start * pxPerBeat,
                    width: Math.max(6, (sectionDraft.end - sectionDraft.start) * pxPerBeat),
                  }}
                >
                  <b>new section</b>
                </div>
              )}
              {sections.map((section, index) => (
                <div
                  key={`${section.start}-${index}`}
                  className="section-block"
                  style={{
                    left: section.start * pxPerBeat,
                    width: Math.max(6, (section.end - section.start) * pxPerBeat),
                  }}
                  onPointerDown={(event) => beginSectionMove(event, index)}
                  onPointerMove={drawSection}
                  onPointerUp={endSection}
                  onDoubleClick={(event) => {
                    event.stopPropagation();
                    setEditingSection(index);
                    setSectionDraftName(section.name);
                  }}
                  onContextMenu={(event) => removeSection(event, index)}
                  title={`${section.name} · bars ${
                    Math.floor(section.start / beatsPerBar(project.time_sig)) + 1
                  } to ${Math.floor(section.end / beatsPerBar(project.time_sig)) + 1} · drag to move · double-click to rename · right-click to remove`}
                >
                  {editingSection === index ? (
                    <input
                      autoFocus
                      value={sectionDraftName}
                      onChange={(event) => setSectionDraftName(event.target.value)}
                      onBlur={() => renameSection(index)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter") renameSection(index);
                        if (event.key === "Escape") setEditingSection(null);
                      }}
                    />
                  ) : (
                    <b>{section.name}</b>
                  )}
                </div>
              ))}
            </div>
            <div
              className="tempo-lane"
              onPointerDown={addTempoPoint}
              onContextMenu={(event) => event.preventDefault()}
              title="Click to add a tempo change · drag it to move it · right-click to remove it"
            >
              <span className="tempo-lane-name">TEMPO</span>
              {tempoChanges.map((change, index) => (
                <div
                  key={`${change.beat}-${index}`}
                  className="tempo-point"
                  style={{
                    left: change.beat * pxPerBeat,
                    top: `${
                      (1 - (change.bpm - TEMPO_MIN) / (TEMPO_MAX - TEMPO_MIN)) * 100
                    }%`,
                  }}
                  onPointerDown={(event) => beginTempoDrag(event, index)}
                  onPointerMove={moveTempoDrag}
                  onPointerUp={endTempoDrag}
                  onContextMenu={(event) => removeTempoPoint(event, index)}
                  title={`${change.bpm.toFixed(1)} BPM at bar ${
                    Math.floor(change.beat / beatsPerBar(project.time_sig)) + 1
                  } · drag to move · right-click to remove`}
                >
                  <b>{change.bpm.toFixed(1)} BPM</b>
                </div>
              ))}
            </div>
            {project.tracks.filter((track) => !track.bus).map((track, index) => (
              <div
                key={track.id}
                data-track-id={track.id}
                data-ppb={pxPerBeat}
                className={`lane${index % 2 === 1 ? " alt" : ""}${
                  selectedTrack === track.id ? " sel" : ""
                }`}
                onContextMenu={(event) => event.preventDefault()}
                onPointerDown={(event) => {
                  onSelectTrack(track.id);
                  // In automation mode the lane edits points, not the playhead.
                  if (track.show_automation) return;
                  if (event.button !== 0) return;
                  const startX = event.clientX;
                  const startY = event.clientY;
                  let moved = false;
                  const move = (moveEvent: PointerEvent) => {
                    if (
                      !moved &&
                      Math.hypot(moveEvent.clientX - startX, moveEvent.clientY - startY) < 5
                    ) {
                      return;
                    }
                    moved = true;
                    setBand({
                      x1: startX,
                      y1: startY,
                      x2: moveEvent.clientX,
                      y2: moveEvent.clientY,
                    });
                  };
                  const up = (upEvent: PointerEvent) => {
                    window.removeEventListener("pointermove", move);
                    window.removeEventListener("pointerup", up);
                    setBand(null);
                    if (!moved) {
                      onSeek(snapBeat(beatAt(upEvent.clientX), snap, project.time_sig));
                      return;
                    }
                    const left = Math.min(startX, upEvent.clientX);
                    const right = Math.max(startX, upEvent.clientX);
                    const top = Math.min(startY, upEvent.clientY);
                    const bottom = Math.max(startY, upEvent.clientY);
                    const hits: string[] = [];
                    document.querySelectorAll<HTMLElement>(".clip[data-clip]").forEach((el) => {
                      const box = el.getBoundingClientRect();
                      if (
                        box.right >= left &&
                        box.left <= right &&
                        box.bottom >= top &&
                        box.top <= bottom
                      ) {
                        const id = el.dataset.clip;
                        if (id) hits.push(id);
                      }
                    });
                    if (hits.length > 0) onSelectClips(hits);
                  };
                  window.addEventListener("pointermove", move);
                  window.addEventListener("pointerup", up);
                }}
                onDoubleClick={(event) => {
                  if (track.kind !== "instrument") return;
                  // A double-click on a clip belongs to that clip: selecting it
                  // opens it. Writing a second, empty clip on top of it would
                  // bury the notes he was trying to open.
                  if ((event.target as HTMLElement).closest(".clip")) return;
                  onCreateMidi(track.id, snapBeat(beatAt(event.clientX), snap, project.time_sig));
                }}
                title={
                  track.kind === "instrument"
                    ? "Double-click an empty spot to write a MIDI clip"
                    : undefined
                }
              >
                {track.show_automation && (
                  <div
                    className="auto-lane"
                    onPointerDown={(event) => {
                      event.stopPropagation();
                      onSelectTrack(track.id);
                      addAutoPoint(event, track);
                    }}
                    onContextMenu={(event) => removeNearestPoint(event, track)}
                  >
                    <svg
                      className="auto-line-svg"
                      viewBox="0 0 1000 100"
                      preserveAspectRatio="none"
                    >
                      <polyline
                        className="auto-line"
                        vectorEffect="non-scaling-stroke"
                        points={lanePoints(track, laneParam(track))
                          .map((point) => {
                            const x =
                              totalWidth > 0
                                ? ((point.beat * pxPerBeat) / totalWidth) * 1000
                                : 0;
                            return `${x},${
                              (1 -
                                laneFrac(
                                  laneParam(track),
                                  point.value,
                                  lanePoints(track, laneParam(track))
                                )) *
                              100
                            }`;
                          })
                          .join(" ")}
                      />
                    </svg>
                    {lanePoints(track, laneParam(track)).map((point, index) => (
                      <div
                        key={`${point.beat}-${index}`}
                        className="auto-point"
                        style={{
                          left: point.beat * pxPerBeat,
                          top: `${
                            (1 -
                              laneFrac(
                                laneParam(track),
                                point.value,
                                lanePoints(track, laneParam(track))
                              )) *
                            100
                          }%`,
                        }}
                        onPointerDown={(event) => beginAutoDrag(event, track, index)}
                        onPointerMove={(event) => moveAutoDrag(event, track)}
                        onPointerUp={() => endAutoDrag(track)}
                        onContextMenu={(event) => removeAutoPoint(event, track, index)}
                        title={`${laneLabel(laneParam(track))} ${laneValue(
                          laneParam(track),
                          point.value
                        )} at beat ${point.beat.toFixed(2)}`}
                      />
                    ))}
                    <span
                      className="auto-tabs"
                      onPointerDown={(event) => event.stopPropagation()}
                    >
                      <span className="auto-tabs-label">Automation</span>
                      {(
                        ["gain", "attack", "release", ...fxParams(track)] as AutoParam[]
                      ).map((param) => (
                        <button
                          key={param}
                          className={`auto-tab${laneParam(track) === param ? " on" : ""}`}
                          onPointerDown={(event) => event.stopPropagation()}
                          onClick={(event) => {
                            event.stopPropagation();
                            onAutoParam(track.id, param);
                          }}
                          title={`Edit this track's ${laneLabel(param).toLowerCase()} lane`}
                        >
                          {laneLabel(param)}
                        </button>
                      ))}
                    </span>
                  </div>
                )}
                {/* A lane on show takes the row: the clips step aside so the
                    curve is what he is reading there. */}
                {!track.show_automation &&
                  project.clips
                  .filter((clip) => clip.track_id === track.id)
                  .map((clip) => {
                    const live = drag && drag.id === clip.id ? drag : null;
                    const carried = drag?.group?.find((item) => item.id === clip.id);
                    const start = live
                      ? live.start
                      : carried && drag
                        ? Math.max(0, carried.start + (drag.start - drag.originStart))
                        : clip.start_beat;
                    const offset = live ? live.offset : clip.source_offset_sec;
                    const duration = live ? live.duration : clip.duration_sec;
                    const midi = isMidiClip(clip);
                    // A stretched clip takes longer on the timeline, so the
                    // drawn width follows the stretch, not just the source.
                    const lengthBeats = live
                      ? Math.max(0.25, duration / secPerBeat)
                      : Math.max(0.25, clipLengthBeats(clip, tempo));
                    const width = Math.max(10, lengthBeats * pxPerBeat);
                    // A clip with takes draws the take that is heard, not the
                    // first one: the engine already plays active_take, so the
                    // picture has to follow it or a later take looks empty.
                    const heardTake = clip.takes?.[clip.active_take ?? 0];
                    const asset = project.media.find(
                      (item) => item.id === (heardTake?.media_id ?? clip.media_id)
                    );
                    return (
                      <div
                        key={clip.id}
                        data-clip={clip.id}
                        className={`clip${selectedClips.includes(clip.id) ? " selected" : ""}${
                          asset?.missing ? " missing" : asset?.changed ? " changed" : ""
                        }`}
                        style={{ left: start * pxPerBeat, width, height: clipHeight }}
                        onPointerDown={(event) => beginDrag(event, clip, track)}
                        onContextMenu={(event) => {
                          event.preventDefault();
                          event.stopPropagation();
                          onClipMenu(clip.id, track.id, event.clientX, event.clientY);
                        }}
                        title={`${clip.name} - drag to move, edges to trim`}
                      >
                        <div className="chead">
                          <span>{clip.name}</span>
                          {clip.takes && clip.takes.length > 1 ? (
                            <em className="clip-take">
                              T{(clip.active_take ?? 0) + 1}/{clip.takes.length}
                            </em>
                          ) : null}
                          <span className="cpos num">{positionLabel(start, project.time_sig)}</span>
                        </div>
                        {midi ? (
                          <MidiPreview
                            clip={clip}
                            lengthBeats={lengthBeats}
                            width={Math.max(1, width - 9)}
                            height={waveHeight}
                            color={track.color}
                          />
                        ) : (
                          <Waveform
                            asset={asset}
                            clip={{ ...clip, source_offset_sec: offset, duration_sec: duration }}
                            width={Math.max(1, width - 9)}
                            height={waveHeight}
                            color="#c6b8a6"
                          />
                        )}
                        {asset?.missing && <span className="clip-state">sample missing</span>}
                        {!asset?.missing && asset?.changed && (
                          <span className="clip-state">sample changed</span>
                        )}
                      </div>
                    );
                  })}
              </div>
            ))}

            {project.tracks.length === 0 && (
              <div className="arr-empty">
                <p className="empty-note">No tracks yet</p>
                <p className="empty-sub">
                  Add an audio track, then import a file or drag one onto the timeline.
                </p>
              </div>
            )}

            <div className="lanes-overlay">
              {Array.from({ length: bars }, (_, index) => (
                <Fragment key={`bar-${index}`}>
                  <i className="g-bar" style={{ left: index * barWidth }} />
                  {Array.from({ length: pulses - 1 }, (_, k) => (
                    <i
                      className="g-beat"
                      key={k}
                      style={{
                        left: index * barWidth + (k + 1) * pulseBeats * pxPerBeat,
                      }}
                    />
                  ))}
                </Fragment>
              ))}
              <div className="playhead" style={{ left: playheadX }}>
                <i />
              </div>
            </div>
          </div>
        </div>
        {band && (
          <div
            className="arr-band"
            style={{
              position: "fixed",
              left: Math.min(band.x1, band.x2),
              top: Math.min(band.y1, band.y2),
              width: Math.abs(band.x2 - band.x1),
              height: Math.abs(band.y2 - band.y1),
              border: "1px solid var(--red)",
              background: "rgba(217, 56, 47, 0.10)",
              pointerEvents: "none",
              zIndex: 40,
            }}
          />
        )}
      </div>
    </section>
  );
}
