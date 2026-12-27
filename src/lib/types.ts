export type TrackKind = "audio" | "instrument" | "bus";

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
  /** Second oscillator detune in cents, 0 leaves it out of the mix. */
  detune_cents: number;
  /** Level of the sub oscillator an octave down, 0..1. */
  sub: number;
  /** Level of the voice's own noise, 0..1. */
  noise: number;
  /** Low-pass cutoff in Hz; 0 leaves the tone untouched. */
  cutoff_hz: number;
  /** How far the envelope opens the filter, 0..1. */
  cutoff_env: number;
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

/** A tempo that starts at a beat and holds until the next change. */
export type TempoChange = {
  beat: number;
  bpm: number;
};

export type Track = {
  id: string;
  name: string;
  kind: TrackKind;
  /** True when this channel is a bus: it sums what plays into it. */
  bus?: boolean;
  /** The bus this channel plays into; absent or null is the master. */
  output?: string | null;
  /** Extra feeds into other buses, on top of the main output. */
  sends?: Send[];
  /** Set while the channel plays a render of itself instead of its clips. */
  frozen?: boolean;
  /** The clips taken off the channel when it was frozen. */
  frozen_clips?: Clip[];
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
  /** Which parameter that lane edits: volume, or a clip envelope's attack and
   *  release. */
  auto_param?: AutoParam;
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
  /** The level envelope this clip plays with. Missing means untouched. */
  env?: ClipEnv | null;
  /** Pitch shift in semitones; 0 plays the source as it is. */
  pitch?: number;
  /** "keep" holds the clip's length while the pitch moves; "length" lets it
   *  get shorter as the pitch goes up, the way a tape does. */
  pitch_mode?: PitchMode;
  /** Every take of this part, oldest first. */
  takes?: Take[];
  /** Which take is heard, as an index into takes. */
  active_take?: number;
};

/** What a clip's envelope does: rise, fall to the sustain level, hold, and
 *  fall to silence at the very end. All four off is a flat clip. */
export type ClipEnv = {
  attack_ms: number;
  decay_ms: number;
  /** Level held after the decay, 0..1. */
  sustain: number;
  release_ms: number;
};

export type PitchMode = "keep" | "length";

/** A clip with no envelope: what a clip plays as when it has none. */
export const FLAT_ENV: ClipEnv = {
  attack_ms: 0,
  decay_ms: 0,
  sustain: 1,
  release_ms: 0,
};

/** The parameters a track's automation lane can follow. */
/** A lane's target: the channel fader, a clip envelope time, or an effect knob
 * named "fx:<effect>:<knob>". */
export type AutoParam = "gain" | "attack" | "release" | `fx:${string}`;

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
  /** Which parameter the points drive: the channel's volume, or the time the
   *  clips' envelopes take to rise (attack) and fall away (release). */
  param: AutoParam | "pan";
  points: AutomationPoint[];
};

export type FxSlot = {
  kind: string;
  enabled: boolean;
  params: Record<string, number>;
};

/** What the song is called and who made it: written into exported files. */
export type ProjectMeta = {
  title: string;
  artist: string;
  album: string;
  genre: string;
  /** A cover image on disk, embedded into files that can carry one. */
  cover: string;
};

/** A named stretch of the arrangement. */
export type Section = {
  start: number;
  end: number;
  name: string;
};

/** A named point in the arrangement. */
export type Marker = {
  beat: number;
  name: string;
};

/** One recorded attempt at the same part. */
export type Take = {
  media_id: string;
  name: string;
};

export type Project = {
  /** Title, artist, album, genre and cover, for the exported files. */
  meta?: ProjectMeta;
  /** Named points in the arrangement. */
  markers?: Marker[];
  /** Named stretches of the arrangement. */
  sections?: Section[];
  name: string;
  tempo: number;
  /** Tempo changes after the start. Empty plays at the project tempo throughout. */
  tempo_changes?: TempoChange[];
  /** Project meter: beats per bar, and the note value that gets one beat.
   *  Older projects have none, and open as 4/4. */
  time_sig?: [number, number];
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
export const DEFAULT_TIME_SIG: [number, number] = [4, 4];
/** The meters the project control steps through. */
export const METERS: [number, number][] = [
  [4, 4],
  [3, 4],
  [5, 4],
  [6, 8],
  [7, 8],
  [12, 8],
];

/** Quarter-note beats in one bar of `timeSig`: 4/4 is 4, 7/8 is 3.5. */
export function beatsPerBar(timeSig?: [number, number]): number {
  const [num, den] = timeSig ?? DEFAULT_TIME_SIG;
  return (Math.max(1, num) * 4) / Math.max(1, den);
}

/** How many pulses (denominator notes) one bar of `timeSig` holds. */
export function pulsesPerBar(timeSig?: [number, number]): number {
  return Math.max(1, (timeSig ?? DEFAULT_TIME_SIG)[0]);
}

export function newId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`;
}

export function isMidiClip(clip: Clip): boolean {
  return clip.kind === "midi";
}

export function clipLengthBeats(clip: Clip, tempo: number): number {
  if (isMidiClip(clip) && clip.length_beats) return clip.length_beats;
  // A stretched clip takes longer on the timeline than its source lasts, and a
  // tape-style pitch shift makes it shorter again.
  return (clip.duration_sec * clipDurRatio(clip, tempo) * tempo) / 60;
}

/** How long the clip lasts, as a multiple of its source seconds: the stretch,
 *  plus the shortening a change-length pitch shift causes. */
export function clipDurRatio(clip: Clip, tempo: number): number {
  const stretch = clipStretchRatio(clip, tempo);
  if (clip.mode === "resample") return stretch;
  const semitones = Math.max(-24, Math.min(24, clip.pitch ?? 0));
  if (clip.pitch_mode !== "length" || Math.abs(semitones) < 0.001) return stretch;
  return stretch / Math.pow(2, semitones / 12);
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

export function snapBeat(
  value: number,
  mode: SnapMode,
  timeSig?: [number, number]
): number {
  if (mode === "off") return Math.max(0, value);
  const step = mode === "bar" ? beatsPerBar(timeSig) : mode === "half" ? 0.5 : 1;
  return Math.max(0, Math.round(value / step) * step);
}

export function formatBeats(beats: number, timeSig?: [number, number]): string {
  const [num, den] = timeSig ?? DEFAULT_TIME_SIG;
  const bpb = beatsPerBar(timeSig);
  const bar = Math.floor(beats / bpb);
  const pulse = (beats - bar * bpb) * (den / 4);
  const beat = Math.floor(pulse) + 1;
  const tick = Math.floor((pulse % 1) * 960);
  const bars = Math.min(bar + 1, 999);
  const beatsOut = Math.min(beat, num);
  return `${String(bars).padStart(3, "0")}.${beatsOut}.${String(tick).padStart(3, "0")}`;
}

/** One extra feed from a channel into a bus, at its own level. */
export type Send = { to: string; level: number };
