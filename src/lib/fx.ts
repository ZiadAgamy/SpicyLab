/**
 * The built-in effects, as the rack draws them.
 *
 * This table is the front end's copy of what the engine's fx.rs understands:
 * the same kinds, the same parameter names, and a range for each. The order of
 * this list is the order the signal runs through the chain.
 */
export type FxParam = {
  key: string;
  label: string;
  min: number;
  max: number;
  step: number;
  unit: string;
  fallback: number;
};

export type FxDef = {
  kind: string;
  name: string;
  blurb: string;
  params: FxParam[];
};

export type FxSlot = {
  kind: string;
  enabled: boolean;
  params: Record<string, number>;
};

export const FX_DEFS: FxDef[] = [
  {
    kind: "filter",
    name: "Filter",
    blurb: "Low pass, high pass or band pass.",
    params: [
      { key: "type", label: "Mode", min: 0, max: 2, step: 1, unit: "", fallback: 0 },
      { key: "cutoff_hz", label: "Cutoff", min: 30, max: 18000, step: 1, unit: "Hz", fallback: 12000 },
      { key: "resonance", label: "Res", min: 0.2, max: 8, step: 0.05, unit: "", fallback: 0.7 },
      { key: "mix", label: "Mix", min: 0, max: 1, step: 0.01, unit: "", fallback: 1 },
    ],
  },
  {
    kind: "eq",
    name: "EQ",
    blurb: "Low shelf, mid bell, high shelf.",
    params: [
      { key: "low_db", label: "Low", min: -18, max: 18, step: 0.1, unit: "dB", fallback: 0 },
      { key: "low_hz", label: "Low Hz", min: 40, max: 400, step: 1, unit: "Hz", fallback: 120 },
      { key: "mid_db", label: "Mid", min: -18, max: 18, step: 0.1, unit: "dB", fallback: 0 },
      { key: "mid_hz", label: "Mid Hz", min: 200, max: 8000, step: 1, unit: "Hz", fallback: 1000 },
      { key: "high_db", label: "High", min: -18, max: 18, step: 0.1, unit: "dB", fallback: 0 },
      { key: "high_hz", label: "High Hz", min: 2000, max: 16000, step: 1, unit: "Hz", fallback: 8000 },
    ],
  },
  {
    kind: "comp",
    name: "Compressor",
    blurb: "Levels the loud parts down.",
    params: [
      { key: "threshold_db", label: "Thresh", min: -60, max: 0, step: 0.5, unit: "dB", fallback: -18 },
      { key: "ratio", label: "Ratio", min: 1, max: 20, step: 0.1, unit: ":1", fallback: 3 },
      { key: "attack_ms", label: "Attack", min: 0.1, max: 200, step: 0.1, unit: "ms", fallback: 10 },
      { key: "release_ms", label: "Release", min: 5, max: 1000, step: 1, unit: "ms", fallback: 120 },
      { key: "makeup_db", label: "Makeup", min: 0, max: 24, step: 0.1, unit: "dB", fallback: 0 },
    ],
  },
  {
    kind: "dist",
    name: "Distortion",
    blurb: "Hard shaping for bite.",
    params: [
      { key: "drive", label: "Drive", min: 0, max: 40, step: 0.1, unit: "", fallback: 6 },
      { key: "tone_hz", label: "Tone", min: 300, max: 16000, step: 10, unit: "Hz", fallback: 4000 },
      { key: "mix", label: "Mix", min: 0, max: 1, step: 0.01, unit: "", fallback: 1 },
      { key: "output_db", label: "Out", min: -24, max: 12, step: 0.1, unit: "dB", fallback: 0 },
    ],
  },
  {
    kind: "sat",
    name: "Saturation",
    blurb: "Soft tape style warmth.",
    params: [
      { key: "drive", label: "Drive", min: 0, max: 30, step: 0.1, unit: "", fallback: 3 },
      { key: "mix", label: "Mix", min: 0, max: 1, step: 0.01, unit: "", fallback: 0.6 },
      { key: "output_db", label: "Out", min: -24, max: 12, step: 0.1, unit: "dB", fallback: 0 },
    ],
  },
  {
    kind: "crush",
    name: "Bit crush",
    blurb: "Coarse, digital grit.",
    params: [
      { key: "bits", label: "Bits", min: 2, max: 16, step: 1, unit: "", fallback: 8 },
      { key: "downsample", label: "Down", min: 1, max: 32, step: 1, unit: "x", fallback: 2 },
      { key: "mix", label: "Mix", min: 0, max: 1, step: 0.01, unit: "", fallback: 0.6 },
    ],
  },
  {
    kind: "chorus",
    name: "Chorus",
    blurb: "Thickens with a moving copy.",
    params: [
      { key: "rate_hz", label: "Rate", min: 0.05, max: 8, step: 0.01, unit: "Hz", fallback: 0.8 },
      { key: "depth", label: "Depth", min: 0, max: 1, step: 0.01, unit: "", fallback: 0.4 },
      { key: "mix", label: "Mix", min: 0, max: 1, step: 0.01, unit: "", fallback: 0.4 },
      { key: "delay_ms", label: "Delay", min: 1, max: 40, step: 0.5, unit: "ms", fallback: 12 },
    ],
  },
  {
    kind: "delay",
    name: "Delay",
    blurb: "Echoes that repeat.",
    params: [
      { key: "time_ms", label: "Time", min: 1, max: 1900, step: 1, unit: "ms", fallback: 250 },
      { key: "feedback", label: "Feed", min: 0, max: 0.95, step: 0.01, unit: "", fallback: 0.3 },
      { key: "mix", label: "Mix", min: 0, max: 1, step: 0.01, unit: "", fallback: 0.25 },
      { key: "tone_hz", label: "Tone", min: 200, max: 18000, step: 10, unit: "Hz", fallback: 6000 },
    ],
  },
  {
    kind: "reverb",
    name: "Reverb",
    blurb: "Room around the sound.",
    params: [
      { key: "decay", label: "Decay", min: 0, max: 0.97, step: 0.01, unit: "", fallback: 0.7 },
      { key: "damp", label: "Damp", min: 0, max: 0.95, step: 0.01, unit: "", fallback: 0.5 },
      { key: "mix", label: "Mix", min: 0, max: 1, step: 0.01, unit: "", fallback: 0.25 },
      { key: "predelay_ms", label: "Pre", min: 0, max: 200, step: 1, unit: "ms", fallback: 20 },
    ],
  },
  {
    kind: "trem",
    name: "Tremolo",
    blurb: "Level that pulses.",
    params: [
      { key: "rate_hz", label: "Rate", min: 0.05, max: 20, step: 0.01, unit: "Hz", fallback: 5 },
      { key: "depth", label: "Depth", min: 0, max: 1, step: 0.01, unit: "", fallback: 0.5 },
      { key: "shape", label: "Shape", min: 0, max: 1, step: 1, unit: "", fallback: 0 },
    ],
  },
  {
    kind: "limiter",
    name: "Limiter",
    blurb: "Stops peaks at the ceiling.",
    params: [
      { key: "ceiling_db", label: "Ceiling", min: -24, max: 0, step: 0.1, unit: "dB", fallback: -1 },
      { key: "release_ms", label: "Release", min: 5, max: 500, step: 1, unit: "ms", fallback: 80 },
    ],
  },
];

export const fxDef = (kind: string) => FX_DEFS.find((def) => def.kind === kind);

/** A fresh slot for an effect, with every parameter at its fallback. */
export function newFxSlot(kind: string): FxSlot {
  const def = fxDef(kind);
  const params: Record<string, number> = {};
  for (const param of def?.params ?? []) params[param.key] = param.fallback;
  return { kind, enabled: true, params };
}

/** The value a slot carries for a parameter, falling back to the default. */
export function fxValue(slot: FxSlot, param: FxParam): number {
  const value = slot.params?.[param.key];
  return typeof value === "number" ? value : param.fallback;
}
