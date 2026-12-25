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
};

export type Clip = {
  id: string;
  track_id: string;
  media_id: string;
  name: string;
  start_beat: number;
  source_offset_sec: number;
  duration_sec: number;
  gain: number;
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

export type Project = {
  name: string;
  tempo: number;
  tracks: Track[];
  clips: Clip[];
  media: MediaAsset[];
  master_gain: number;
};

export const TRACK_COLORS = ["#ff8a3d", "#4ea1ff", "#4ade80", "#c084fc", "#f472b6", "#facc15"];
export const BEATS_PER_BAR = 4;

export function newId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`;
}

export function clipLengthBeats(clip: Clip, tempo: number): number {
  return (clip.duration_sec * tempo) / 60;
}

export function clipEndBeat(clip: Clip, tempo: number): number {
  return clip.start_beat + clipLengthBeats(clip, tempo);
}

export function projectEndBeat(project: Project): number {
  return project.clips.reduce((max, clip) => Math.max(max, clipEndBeat(clip, project.tempo)), 0);
}

export type SnapMode = "bar" | "beat" | "off";

export function snapBeat(value: number, mode: SnapMode): number {
  if (mode === "off") return Math.max(0, value);
  const step = mode === "bar" ? BEATS_PER_BAR : 1;
  return Math.max(0, Math.round(value / step) * step);
}

export function formatBeats(beats: number): string {
  const bar = Math.floor(beats / BEATS_PER_BAR) + 1;
  const beat = Math.floor(beats % BEATS_PER_BAR) + 1;
  const tick = Math.floor((beats % 1) * 960);
  return `${String(bar).padStart(3, "0")}.${beat}.${String(tick).padStart(3, "0")}`;
}
