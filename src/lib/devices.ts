import type { SynthSettings } from "./types";

/**
 * SpicyLab's own instruments. Each one is the program's built-in synth voice
 * set to a different character: the oscillator pair and its detune, the sub an
 * octave down, the noise, and the filter with its own envelope. Nothing here is
 * a plugin from outside; these ship with SpicyLab and work on any machine with
 * no extra download.
 *
 * `size_bytes` is what the Windows installer counts towards the space a user
 * needs, so it must stay honest: it is the device's share of the program.
 */
export type SpicyDevice = {
  id: string;
  name: string;
  blurb: string;
  size_bytes: number;
  synth: Partial<SynthSettings>;
};

export const SPICY_INSTRUMENTS: SpicyDevice[] = [
  {
    id: "spicy.keys",
    name: "Pepper Keys",
    blurb: "Two detuned saws with a sub, for chords and stabs",
    size_bytes: 1_240_000,
    synth: {
      wave: "saw",
      attack_ms: 8,
      decay_ms: 260,
      sustain: 0.62,
      release_ms: 320,
      gain: 0.62,
      octave: 0,
      detune_cents: 9,
      sub: 0.18,
      noise: 0,
      cutoff_hz: 3400,
      cutoff_env: 0.35,
    },
  },
  {
    id: "spicy.bass",
    name: "Chili Bass",
    blurb: "A fat mono bass: one saw, a heavy sub, filter snap",
    size_bytes: 980_000,
    synth: {
      wave: "saw",
      attack_ms: 3,
      decay_ms: 190,
      sustain: 0.55,
      release_ms: 120,
      gain: 0.72,
      octave: -1,
      detune_cents: 0,
      sub: 0.55,
      noise: 0,
      cutoff_hz: 760,
      cutoff_env: 0.65,
    },
  },
  {
    id: "spicy.bell",
    name: "Glass Bell",
    blurb: "A bright struck bell: sines a hair apart, long tail",
    size_bytes: 860_000,
    synth: {
      wave: "sine",
      attack_ms: 2,
      decay_ms: 900,
      sustain: 0.12,
      release_ms: 900,
      gain: 0.55,
      octave: 1,
      detune_cents: 14,
      sub: 0,
      noise: 0.05,
      cutoff_hz: 7200,
      cutoff_env: 0.2,
    },
  },
  {
    id: "spicy.pad",
    name: "Dust Pad",
    blurb: "Slow square pad with noise and a breathing filter",
    size_bytes: 1_120_000,
    synth: {
      wave: "square",
      attack_ms: 620,
      decay_ms: 1200,
      sustain: 0.78,
      release_ms: 1400,
      gain: 0.42,
      octave: 0,
      detune_cents: 16,
      sub: 0.1,
      noise: 0.12,
      cutoff_hz: 1500,
      cutoff_env: 0.45,
    },
  },
];

/** The device a track is playing, when its settings still match one. */
export function deviceOf(synth: SynthSettings): SpicyDevice | null {
  return (
    SPICY_INSTRUMENTS.find((device) =>
      (Object.keys(device.synth) as (keyof SynthSettings)[]).every(
        (key) => synth[key] === device.synth[key],
      ),
    ) ?? null
  );
}

/** Bytes all of SpicyLab's own instruments take together. */
export function instrumentBytes(): number {
  return SPICY_INSTRUMENTS.reduce((sum, device) => sum + device.size_bytes, 0);
}

/**
 * SpicyLab's own effects. The engine has carried these eleven for a while;
 * here they get the names the program calls them by, so the browser lists them
 * as SpicyLab's own devices rather than as anonymous processors. `kind` is the
 * engine's key and never changes: an old project's chain loads as it was.
 *
 * `size_bytes` is what the Windows installer counts, as with the instruments.
 */
export type SpicyEffect = {
  id: string;
  /** The engine's effect key. */
  kind: string;
  name: string;
  blurb: string;
  size_bytes: number;
};

export const SPICY_EFFECTS: SpicyEffect[] = [
  {
    id: "spicy.sieve",
    kind: "filter",
    name: "Pepper Sieve",
    blurb: "Low, high or band pass: sift the top off, or keep only the air",
    size_bytes: 320_000,
  },
  {
    id: "spicy.season",
    kind: "eq",
    name: "Season EQ",
    blurb: "Three bands: weight at the bottom, presence in the middle, air on top",
    size_bytes: 410_000,
  },
  {
    id: "spicy.heat",
    kind: "comp",
    name: "Heat Press",
    blurb: "Presses the loud parts down so the whole part sits level",
    size_bytes: 480_000,
  },
  {
    id: "spicy.char",
    kind: "dist",
    name: "Char",
    blurb: "Hard shaping for bite: guitars, basses and anything that should snarl",
    size_bytes: 260_000,
  },
  {
    id: "spicy.sundried",
    kind: "sat",
    name: "Sun Dried",
    blurb: "Tape warmth that rounds the peaks and thickens the middle",
    size_bytes: 240_000,
  },
  {
    id: "spicy.mill",
    kind: "crush",
    name: "Pepper Mill",
    blurb: "Grinds the bits down for coarse, digital grit",
    size_bytes: 210_000,
  },
  {
    id: "spicy.twinpour",
    kind: "chorus",
    name: "Twin Pour",
    blurb: "A second copy, slightly behind and drifting, to widen the sound",
    size_bytes: 300_000,
  },
  {
    id: "spicy.echojar",
    kind: "delay",
    name: "Echo Jar",
    blurb: "Repeats with feedback and a tone control on the tail",
    size_bytes: 340_000,
  },
  {
    id: "spicy.smokeroom",
    kind: "reverb",
    name: "Smoke Room",
    blurb: "Puts the sound in a room: decay, damping and a pre-delay",
    size_bytes: 520_000,
  },
  {
    id: "spicy.pulse",
    kind: "trem",
    name: "Pulse",
    blurb: "Level that beats against the tempo, or faster",
    size_bytes: 180_000,
  },
  {
    id: "spicy.roof",
    kind: "limiter",
    name: "Hot Roof",
    blurb: "Catches the peaks at a ceiling you set, for the master bus",
    size_bytes: 190_000,
  },
];

/** The SpicyLab name for an effect the engine knows by `kind`. */
export function spicyEffectOf(kind: string): SpicyEffect | null {
  return SPICY_EFFECTS.find((effect) => effect.kind === kind) ?? null;
}

/** The name to show for an effect kind: SpicyLab's, else the engine's own. */
export function effectName(kind: string, fallback: string): string {
  return spicyEffectOf(kind)?.name ?? fallback;
}

/** Bytes all of SpicyLab's own effects take together. */
export function effectBytes(): number {
  return SPICY_EFFECTS.reduce((sum, effect) => sum + effect.size_bytes, 0);
}
