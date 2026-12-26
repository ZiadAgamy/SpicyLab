export type TrackKind = "audio" | "instrument";

export type FilterSettings = {
  enabled: boolean;
  cutoff_hz: number;
  resonance: number;
};

export type DelaySettings = {
  enabled: boolean;
  time_ms: number;
  feedback: number;
  mix: number;
};

export type SynthSettings = {
  wave: "sine" | "saw" | "square";
  attack_ms: number;
  decay_ms: number;
  sustain: number;
  release_ms: number;
  gain: number;
  octave: number;
};

/** A sample played across the keyboard, pitched from its root note. */
export type Sample = {
  media_id: string;
  /** The note the sample sounds at its own speed, 60 is C4. */
  root_note: number;
};

/**
 * A VST3 plugin on a channel. `path` is the plugin file the engine loads;
 * `state` is the plugin's own saved blob, kept so the project reopens the way
 * it sounded.
 */
export type VstRef = {
  path: string;
  name: string;
  uid?: string;
  instrument?: boolean;
  enabled: boolean;
  params: Record<string, number>;
  state?: string;
};

export type Track = {
  id: string;
  name: string;
  kind: TrackKind;
  color: string;
  muted: boolean;
  solo: boolean;
  height: number;
  gain: number;
  pan: number;
  filter: FilterSettings;
  delay: DelaySettings;
  synth: SynthSettings;
  /** Set on an instrument track that plays a sample instead of the oscillator. */
  sample?: Sample | null;
  /** The built-in effects on this channel, in processing order. */
  fx: FxSlot[];
  /** Automation lanes for this channel. */
  automation: AutomationLane[];
  /** Whether the arrangement is showing this channel's automation lane. */
  show_automation: boolean;
  /** A VST3 plugin on this channel, when one is loaded. */
  vst?: VstRef | null;
};

/** One note in a MIDI clip. `start` and `length` are in beats. */
export type Note = {
  id: string;
  /** MIDI note number: 60 is C4. */
  pitch: number;
  start: number;
  length: number;
  velocity: number;
};

export type ClipKind = "audio" | "midi";

export type Clip = {
  id: string;
  track_id: string;
  media_id: string;
  name: string;
  start_beat: number;
  source_offset_sec: number;
  duration_sec: number;
  gain: number;
  /** Missing on older projects, which are all audio. */
  kind?: ClipKind;
  /** MIDI clips are measured in beats; audio clips in seconds. */
  length_beats?: number;
  notes?: Note[];
  /** How much longer this clip plays than its source. 2 is twice as long. */
  stretch?: number;
  /** "stretch" keeps the pitch, "resample" moves it with the speed. */
  mode?: "stretch" | "resample";
  /** Follow the project tempo, from the tempo the source was recorded at. */
  follow_tempo?: boolean;
  source_tempo?: number;
};

export type MediaAsset = {
  id: string;
  name: string;
  path: string;
  /** path stored in the project file, relative to it */
  relative_path?: string;
  sha256?: string;
  byte_size?: number;
  /** the sample file is not where the project says it is */
  missing?: boolean;
  /** the file is there but its hash differs from the one saved */
  changed?: boolean;
  source_rate: number;
  duration_sec: number;
  peaks: [number, number][];
};

export type AutomationPoint = {
  /** Position on the timeline, in beats. */
  beat: number;
  /** 0..2 for gain (1 is unity), -1..1 for pan. */
  value: number;
};

export type AutomationLane = {
  param: "gain" | "pan";
  points: AutomationPoint[];
};

export type FxSlot = {
  kind: string;
  enabled: boolean;
  params: Record<string, number>;
};

export type Project = {
  name: string;
  tempo: number;
  tracks: Track[];
  clips: Clip[];
  media: MediaAsset[];
  master_gain: number;
  master_fx: FxSlot[];
  /** A VST3 plugin on the master bus, when one is loaded. */
  master_vst?: VstRef | null;
};

export const TRACK_COLORS = ["#d9382f", "#c08a3e", "#4e8f86", "#4e7fb0", "#8b6fae"];
export const BEATS_PER_BAR = 4;

export function newId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`;
}

export function isMidiClip(clip: Clip): boolean {
  return clip.kind === "midi";
}

export function clipLengthBeats(clip: Clip, tempo: number): number {
  if (isMidiClip(clip) && clip.length_beats) return clip.length_beats;
  // A stretched clip takes longer on the timeline than its source lasts.
  const ratio = clipStretchRatio(clip, tempo);
  return (clip.duration_sec * ratio * tempo) / 60;
}

/** How much longer a clip plays than its source, tempo following included. */
export function clipStretchRatio(clip: Clip, tempo: number): number {
  let ratio = clip.stretch && clip.stretch > 0.05 ? clip.stretch : 1;
  const sourceTempo = clip.source_tempo ?? 0;
  if (clip.follow_tempo && sourceTempo > 1 && tempo > 1) {
    ratio *= tempo / sourceTempo;
  }
  return Math.min(10, Math.max(0.1, ratio));
}

/** The step a click snaps to, in beats. Off means no snapping at all. */
export function snapStep(mode: SnapMode): number {
  if (mode === "off") return 0;
  // notes are written finer than clips: a bar of snap is one beat here
  return mode === "bar" ? 1 : mode === "half" ? 0.25 : 0.5;
}

const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];

/** MIDI note number to the name it is played as (60 is C4). */
export function noteName(note: number): string {
  const pitch = Math.max(0, Math.min(127, Math.round(note)));
  return `${NOTE_NAMES[pitch % 12]}${Math.floor(pitch / 12) - 1}`;
}

export function clipEndBeat(clip: Clip, tempo: number): number {
  return clip.start_beat + clipLengthBeats(clip, tempo);
}

export function projectEndBeat(project: Project): number {
  return project.clips.reduce((max, clip) => Math.max(max, clipEndBeat(clip, project.tempo)), 0);
}

export type SnapMode = "bar" | "beat" | "half" | "off";

export function snapBeat(value: number, mode: SnapMode): number {
  if (mode === "off") return Math.max(0, value);
  const step = mode === "bar" ? BEATS_PER_BAR : mode === "half" ? 0.5 : 1;
  return Math.max(0, Math.round(value / step) * step);
}

export function formatBeats(beats: number): string {
  const bar = Math.floor(beats / BEATS_PER_BAR) + 1;
  const beat = Math.floor(beats % BEATS_PER_BAR) + 1;
  const tick = Math.floor((beats % 1) * 960);
  return `${String(bar).padStart(3, "0")}.${beat}.${String(tick).padStart(3, "0")}`;
}
