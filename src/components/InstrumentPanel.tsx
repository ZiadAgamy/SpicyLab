import type { Track } from "../lib/types";
import { deviceOf } from "../lib/devices";
import { Slider } from "./Controls";

type Props = {
  track: Track;
  onChange: (patch: Partial<Track>) => void;
  /** Name of the sample loaded on this track, when one is loaded. */
  sampleName: string | null;
  onLoadSample: () => void;
};

const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];

function noteName(note: number) {
  return `${NOTE_NAMES[((note % 12) + 12) % 12]}${Math.floor(note / 12) - 1}`;
}

const WAVES: { value: "sine" | "saw" | "square"; label: string }[] = [
  { value: "sine", label: "Sine" },
  { value: "saw", label: "Saw" },
  { value: "square", label: "Square" },
];

const OCTAVES = [-2, -1, 0, 1, 2];

function Row({
  label,
  value,
  children,
}: {
  label: string;
  value: string;
  children: React.ReactNode;
}) {
  return (
    <div className="ip-row">
      <span className="ip-k">{label}</span>
      {children}
      <span className="ip-v num">{value}</span>
    </div>
  );
}

/**
 * The instrument's own controls, beside the keyboard. Every value is a real
 * synth or filter parameter the engine already reads.
 */
export default function InstrumentPanel({
  track,
  onChange,
  sampleName,
  onLoadSample,
}: Props) {
  const synth = track.synth;
  const filter = track.filter;
  const sample = track.sample ?? null;
  const device = deviceOf(synth);
  const ms = (value: number) => `${Math.round(value)} ms`;

  return (
    <div className="ipanel">
      {device && (
        <p className="ip-banner">
          {device.name}: {device.blurb}. Every control below is this instrument's.
        </p>
      )}
      {track.vst?.instrument && (
        <p className="ip-banner">
          {track.vst.name} plays this track. The oscillator and sampler below are off while a
          plugin instrument is loaded.
        </p>
      )}
      <div className="ip-group">
        <span className="ip-head">Sampler</span>
        <Row label="Sample" value={sample ? "loaded" : "none"}>
          <div className="ip-steps">
            <button
              className="tg wide"
              onClick={onLoadSample}
              title={
                sample
                  ? "Replace the sample on this instrument"
                  : "Load a wav, mp3, flac or ogg file and play it across the keyboard"
              }
            >
              {sample ? "Replace" : "Load sample"}
            </button>
            {sample && (
              <button
                className="tg tiny-step"
                onClick={() => onChange({ sample: null })}
                title="Drop the sample and go back to the oscillator"
              >
                Clear
              </button>
            )}
          </div>
        </Row>
        <Row label="File" value="">
          <span className="ip-sample" title={sampleName ?? ""}>
            {sample ? (sampleName ?? "file missing") : "no sample loaded"}
          </span>
        </Row>
        {sample && (
          <Row label="Root" value={noteName(sample.root_note)}>
            <div className="ip-steps">
              <button
                className="tg tiny-step"
                onClick={() =>
                  onChange({ sample: { ...sample, root_note: Math.max(0, sample.root_note - 1) } })
                }
                title="The sample sounds one semitone lower"
              >
                -
              </button>
              <button
                className="tg tiny-step"
                onClick={() =>
                  onChange({
                    sample: { ...sample, root_note: Math.min(127, sample.root_note + 1) },
                  })
                }
                title="The sample sounds one semitone higher"
              >
                +
              </button>
            </div>
          </Row>
        )}
      </div>

      <div className="ip-group">
        <span className="ip-head">{sample ? "Oscillator (unused)" : "Oscillator"}</span>
        <div className="ip-waves">
          {WAVES.map((wave) => (
            <button
              key={wave.value}
              className={`tg wide${synth.wave === wave.value ? " on" : ""}`}
              onClick={() => onChange({ synth: { ...synth, wave: wave.value } })}
              title={`${wave.label} wave`}
            >
              {wave.label}
            </button>
          ))}
        </div>
        <Row
          label="Octave"
          value={`C${3 + synth.octave}`}
        >
          <div className="ip-steps">
            {OCTAVES.map((octave) => (
              <button
                key={octave}
                className={`tg tiny-step${synth.octave === octave ? " on" : ""}`}
                onClick={() => onChange({ synth: { ...synth, octave } })}
                title={`Octave ${octave}`}
              >
                {octave > 0 ? `+${octave}` : octave}
              </button>
            ))}
          </div>
        </Row>
      </div>

      <div className="ip-group">
        <span className="ip-head">Envelope</span>
        <Row label="Attack" value={ms(synth.attack_ms)}>
          <Slider
            value={synth.attack_ms / 2000}
            onChange={(next) => onChange({ synth: { ...synth, attack_ms: next * 2000 } })}
            title="Attack"
          />
        </Row>
        <Row label="Decay" value={ms(synth.decay_ms)}>
          <Slider
            value={synth.decay_ms / 2000}
            onChange={(next) => onChange({ synth: { ...synth, decay_ms: next * 2000 } })}
            title="Decay"
          />
        </Row>
        <Row label="Sustain" value={`${Math.round(synth.sustain * 100)}%`}>
          <Slider
            value={synth.sustain}
            onChange={(next) => onChange({ synth: { ...synth, sustain: next } })}
            title="Sustain"
          />
        </Row>
        <Row label="Release" value={ms(synth.release_ms)}>
          <Slider
            value={synth.release_ms / 4000}
            onChange={(next) => onChange({ synth: { ...synth, release_ms: next * 4000 } })}
            title="Release"
          />
        </Row>
      </div>

      <div className="ip-group">
        <span className="ip-head">Filter</span>
        <Row label="Cutoff" value={`${Math.round(filter.cutoff_hz)} Hz`}>
          <Slider
            value={
              (Math.log(filter.cutoff_hz) - Math.log(200)) / (Math.log(18000) - Math.log(200))
            }
            onChange={(next) =>
              onChange({
                filter: {
                  ...filter,
                  cutoff_hz: Math.round(
                    Math.exp(Math.log(200) + next * (Math.log(18000) - Math.log(200)))
                  ),
                },
              })
            }
            title="Filter cutoff"
          />
        </Row>
        <Row label="Res" value={filter.resonance.toFixed(2)}>
          <Slider
            value={filter.resonance}
            onChange={(next) => onChange({ filter: { ...filter, resonance: next } })}
            title="Filter resonance"
          />
        </Row>
        <Row label="Level" value={`${Math.round(synth.gain * 100)}%`}>
          <Slider
            value={synth.gain}
            onChange={(next) => onChange({ synth: { ...synth, gain: next } })}
            title="Instrument level"
          />
        </Row>
      </div>
    </div>
  );
}
