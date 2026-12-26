import { TRACK_COLORS, newId } from "./types";
import type { Clip, Note, Project, SynthSettings, Track, TrackKind } from "./types";

/** A track shaped like the ones the app adds by hand, with the parts a
 *  template cares about overridden. */
function track(
  name: string,
  kind: TrackKind,
  index: number,
  synth: Partial<SynthSettings> = {}
): Track {
  return {
    id: newId("track"),
    name,
    kind,
    color: TRACK_COLORS[index % TRACK_COLORS.length],
    muted: false,
    solo: false,
    height: 96,
    gain: 1,
    pan: 0,
    filter: { enabled: false, cutoff_hz: 12000, resonance: 0.7 },
    delay: { enabled: false, time_ms: 250, feedback: 0.3, mix: 0.25 },
    synth: {
      wave: "sine",
      attack_ms: 8,
      decay_ms: 140,
      sustain: 0.65,
      release_ms: 240,
      gain: 0.7,
      octave: 0,
      detune_cents: 0,
      sub: 0,
      noise: 0,
      cutoff_hz: 0,
      cutoff_env: 0,
      ...synth,
    },
    fx: [],
    automation: [],
    show_automation: false,
  };
}

/** Notes written as [pitch, start beat, length in beats]. */
function notes(pattern: number[][]): Note[] {
  return pattern.map(([pitch, start, length]) => ({
    id: newId("note"),
    pitch,
    start,
    length,
    velocity: 100,
  }));
}

function midiClip(
  trackId: string,
  name: string,
  lengthBeats: number,
  tempo: number,
  pattern: number[][]
): Clip {
  return {
    id: newId("clip"),
    track_id: trackId,
    media_id: "",
    name,
    start_beat: 0,
    source_offset_sec: 0,
    duration_sec: (lengthBeats * 60) / tempo,
    gain: 1,
    kind: "midi",
    length_beats: lengthBeats,
    notes: notes(pattern),
  };
}

function project(name: string, tempo: number, tracks: Track[], clips: Clip[]): Project {
  return { name, tempo, tracks, clips, media: [], master_gain: 1, master_fx: [] };
}

/** What a new project can start from. Every template is a real project: its
 *  tracks and its part are written by the same code the app uses by hand. */
export type Template = {
  id: string;
  name: string;
  blurb: string;
  /** The file name the save dialog starts with. */
  suggest: string;
  meta: string;
  build: () => Project;
};

const beat = (): Project => {
  const tempo = 120;
  const drums = track("Drums", "instrument", 0, {
    wave: "square",
    attack_ms: 1,
    decay_ms: 90,
    sustain: 0.05,
    release_ms: 60,
    gain: 0.85,
    octave: -2,
    noise: 0.3,
  });
  const bass = track("Bass", "instrument", 1, {
    wave: "sine",
    attack_ms: 4,
    decay_ms: 180,
    sustain: 0.5,
    release_ms: 120,
    gain: 0.85,
    octave: -1,
    sub: 0.35,
  });
  const keys = track("Keys", "instrument", 2, {
    wave: "saw",
    attack_ms: 6,
    decay_ms: 220,
    sustain: 0.35,
    release_ms: 260,
    gain: 0.45,
    detune_cents: 9,
    cutoff_hz: 2600,
    cutoff_env: 0.5,
  });
  return project("Beat", tempo, [drums, bass, keys], [
    midiClip(drums.id, "Drums", 8, tempo, [
      [36, 0, 0.5], [36, 2, 0.5], [36, 4, 0.5], [36, 5.5, 0.5],
      [44, 1, 0.25], [44, 3, 0.25], [44, 6, 0.25], [44, 7.5, 0.25],
    ]),
    midiClip(bass.id, "Bass", 8, tempo, [
      [45, 0, 1.5], [45, 2, 0.5], [48, 3, 1], [43, 4, 1.5], [45, 6, 2],
    ]),
    midiClip(keys.id, "Keys", 8, tempo, [
      [57, 0, 1], [60, 0, 1], [64, 0, 1],
      [55, 2, 1], [59, 2, 1], [62, 2, 1],
      [57, 4, 1], [60, 4, 1], [64, 4, 1],
      [53, 6, 2], [57, 6, 2], [60, 6, 2],
    ]),
  ]);
};

const song = (): Project => {
  const tempo = 100;
  const chords = track("Chords", "instrument", 0, {
    wave: "saw",
    attack_ms: 14,
    decay_ms: 300,
    sustain: 0.4,
    release_ms: 420,
    gain: 0.4,
    detune_cents: 6,
    cutoff_hz: 3200,
    cutoff_env: 0.4,
  });
  const bass = track("Bass", "instrument", 1, {
    wave: "sine",
    attack_ms: 6,
    decay_ms: 220,
    sustain: 0.55,
    release_ms: 160,
    gain: 0.8,
    octave: -1,
    sub: 0.3,
  });
  const lead = track("Lead", "instrument", 2, {
    wave: "square",
    attack_ms: 10,
    decay_ms: 200,
    sustain: 0.45,
    release_ms: 220,
    gain: 0.4,
    octave: 1,
    cutoff_hz: 4200,
  });
  return project("Song", tempo, [chords, bass, lead], [
    midiClip(chords.id, "Chords", 16, tempo, [
      [53, 0, 3.5], [57, 0, 3.5], [60, 0, 3.5],
      [55, 4, 3.5], [59, 4, 3.5], [62, 4, 3.5],
      [57, 8, 3.5], [60, 8, 3.5], [64, 8, 3.5],
      [53, 12, 3.5], [57, 12, 3.5], [60, 12, 3.5],
    ]),
    midiClip(bass.id, "Bass", 16, tempo, [
      [41, 0, 3.5], [43, 4, 3.5], [45, 8, 3.5], [41, 12, 3.5],
    ]),
    midiClip(lead.id, "Lead", 16, tempo, [
      [72, 2, 1], [74, 3, 0.5], [76, 3.5, 0.5], [79, 4, 2],
      [77, 8, 1], [76, 9, 1], [72, 10, 2], [69, 13, 2.5],
    ]),
  ]);
};

const voice = (): Project =>
  project("Podcast", 120, [
    track("Voice", "audio", 0),
    track("Music bed", "audio", 1),
  ], []);

const mixing = (): Project =>
  project("Mix", 120, [
    track("Drums", "audio", 0),
    track("Bass", "audio", 1),
    track("Guitar", "audio", 2),
    track("Vocals", "audio", 3),
  ], []);

const empty = (): Project => project("Untitled", 120, [], []);

export const TEMPLATES: Template[] = [
  {
    id: "empty",
    name: "Empty project",
    blurb: "No tracks at all. Add what you need.",
    suggest: "Untitled",
    meta: "120 BPM · no tracks",
    build: empty,
  },
  {
    id: "beat",
    name: "Beat",
    blurb: "Drums, bass and keys with a two-bar part written.",
    suggest: "Beat",
    meta: "120 BPM · 3 instrument tracks",
    build: beat,
  },
  {
    id: "song",
    name: "Song sketch",
    blurb: "Chords, bass and a lead line over four bars.",
    suggest: "Song",
    meta: "100 BPM · 3 instrument tracks",
    build: song,
  },
  {
    id: "voice",
    name: "Voice and music",
    blurb: "Two audio tracks: one for the voice, one for the bed.",
    suggest: "Podcast",
    meta: "120 BPM · 2 audio tracks",
    build: voice,
  },
  {
    id: "mixing",
    name: "Mixing desk",
    blurb: "Four audio tracks named for a band, ready for stems.",
    suggest: "Mix",
    meta: "120 BPM · 4 audio tracks",
    build: mixing,
  },
];
