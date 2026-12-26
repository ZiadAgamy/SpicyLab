/** Cutting, fading and encoding a sample in the webview, for the clip editor.
 *
 *  Every function here works on a plain float buffer, one array per channel, so
 *  the editor can show the result of an edit before anything is written to
 *  disk. Nothing touches the file in the sample pack: the edit is rendered into
 *  a new WAV and handed to the engine as a new media asset.
 */

export type Audio = {
  /** One Float32Array per channel, all the same length. */
  channels: Float32Array[];
  sampleRate: number;
};

export function durationOf(audio: Audio): number {
  const first = audio.channels[0];
  return first ? first.length / audio.sampleRate : 0;
}

export function fromBuffer(buffer: AudioBuffer): Audio {
  const channels: Float32Array[] = [];
  for (let index = 0; index < buffer.numberOfChannels; index += 1) {
    channels.push(new Float32Array(buffer.getChannelData(index)));
  }
  return { channels, sampleRate: buffer.sampleRate };
}

export function toBuffer(context: BaseAudioContext, audio: Audio): AudioBuffer {
  const buffer = context.createBuffer(
    Math.max(1, audio.channels.length),
    Math.max(1, audio.channels[0]?.length ?? 1),
    audio.sampleRate,
  );
  audio.channels.forEach((data, index) => {
    buffer.getChannelData(index).set(data);
  });
  return buffer;
}

/** Peak height per bucket, across every channel, for the waveform drawing. */
export function peaksOf(audio: Audio, buckets: number): number[] {
  const first = audio.channels[0];
  if (!first || first.length === 0) return [];
  const step = Math.max(1, Math.floor(first.length / buckets));
  const out: number[] = [];
  for (let bucket = 0; bucket < buckets; bucket += 1) {
    const from = bucket * step;
    const to = Math.min(from + step, first.length);
    let peak = 0;
    for (const channel of audio.channels) {
      for (let index = from; index < to; index += 1) {
        const value = Math.abs(channel[index]);
        if (value > peak) peak = value;
      }
    }
    out.push(peak);
  }
  return out;
}

function slice(audio: Audio, fromSample: number, toSample: number): Audio {
  const from = Math.max(0, Math.min(audio.channels[0].length, Math.round(fromSample)));
  const to = Math.max(from, Math.min(audio.channels[0].length, Math.round(toSample)));
  return {
    sampleRate: audio.sampleRate,
    channels: audio.channels.map((channel) => channel.slice(from, to)),
  };
}

/** Keep only the region between two times, in seconds. */
export function trim(audio: Audio, fromSec: number, toSec: number): Audio {
  const rate = audio.sampleRate;
  return slice(audio, fromSec * rate, toSec * rate);
}

/** Take the region between two times out, and close the gap behind it. */
export function cut(audio: Audio, fromSec: number, toSec: number): Audio {
  const rate = audio.sampleRate;
  const total = audio.channels[0]?.length ?? 0;
  const from = Math.max(0, Math.min(total, Math.round(fromSec * rate)));
  const to = Math.max(from, Math.min(total, Math.round(toSec * rate)));
  const channels = audio.channels.map((channel) => {
    const out = new Float32Array(channel.length - (to - from));
    out.set(channel.subarray(0, from), 0);
    out.set(channel.subarray(to), from);
    return out;
  });
  return { channels, sampleRate: rate };
}

/** Multiply every sample by a gain in dB, in place. */
export function applyGain(audio: Audio, db: number): void {
  if (Math.abs(db) < 0.001) return;
  const factor = Math.pow(10, db / 20);
  for (const channel of audio.channels) {
    for (let index = 0; index < channel.length; index += 1) {
      channel[index] *= factor;
    }
  }
}

/** Scale the whole edit so its loudest sample sits just under the ceiling. */
export function normalise(audio: Audio, ceilingDb = -0.3): number {
  let peak = 0;
  for (const channel of audio.channels) {
    for (let index = 0; index < channel.length; index += 1) {
      const value = Math.abs(channel[index]);
      if (value > peak) peak = value;
    }
  }
  if (peak <= 0.000001) return 0;
  const target = Math.pow(10, ceilingDb / 20);
  const factor = target / peak;
  for (const channel of audio.channels) {
    for (let index = 0; index < channel.length; index += 1) {
      channel[index] *= factor;
    }
  }
  return 20 * Math.log10(factor);
}

/** Straight-line fades at each end, in place. */
export function applyFades(audio: Audio, inMs: number, outMs: number): void {
  const rate = audio.sampleRate;
  const total = audio.channels[0]?.length ?? 0;
  const inSamples = Math.min(total, Math.round((Math.max(0, inMs) / 1000) * rate));
  const outSamples = Math.min(total, Math.round((Math.max(0, outMs) / 1000) * rate));
  for (const channel of audio.channels) {
    for (let index = 0; index < inSamples; index += 1) {
      channel[index] *= index / inSamples;
    }
    for (let index = 0; index < outSamples; index += 1) {
      const at = total - 1 - index;
      if (at < 0) break;
      channel[at] *= index / outSamples;
    }
  }
}

/** A copy with gain, normalise and fades applied, leaving the source alone. */
export function render(
  audio: Audio,
  options: { gainDb: number; normalise: boolean; fadeInMs: number; fadeOutMs: number },
): { audio: Audio; normaliseDb: number } {
  const copy: Audio = {
    sampleRate: audio.sampleRate,
    channels: audio.channels.map((channel) => new Float32Array(channel)),
  };
  let normaliseDb = 0;
  if (options.normalise) {
    // Normalise first, then the gain the user dialled, so the two are readable
    // on their own: normalise sets the peak, gain moves it from there.
    normaliseDb = normalise(copy);
  }
  applyGain(copy, options.gainDb);
  applyFades(copy, options.fadeInMs, options.fadeOutMs);
  return { audio: copy, normaliseDb };
}

/** 16-bit PCM WAV bytes, which the engine reads back through the same path as
 *  any other imported file. */
export function encodeWav(audio: Audio): Uint8Array {
  const channels = Math.max(1, audio.channels.length);
  const frames = audio.channels[0]?.length ?? 0;
  const bytesPerSample = 2;
  const dataBytes = frames * channels * bytesPerSample;
  const buffer = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buffer);
  const ascii = (offset: number, text: string) => {
    for (let index = 0; index < text.length; index += 1) {
      view.setUint8(offset + index, text.charCodeAt(index));
    }
  };
  ascii(0, "RIFF");
  view.setUint32(4, 36 + dataBytes, true);
  ascii(8, "WAVE");
  ascii(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, audio.sampleRate, true);
  view.setUint32(28, audio.sampleRate * channels * bytesPerSample, true);
  view.setUint16(32, channels * bytesPerSample, true);
  view.setUint16(34, 16, true);
  ascii(36, "data");
  view.setUint32(40, dataBytes, true);
  let offset = 44;
  for (let frame = 0; frame < frames; frame += 1) {
    for (let channel = 0; channel < channels; channel += 1) {
      const value = Math.max(-1, Math.min(1, audio.channels[channel]?.[frame] ?? 0));
      view.setInt16(offset, Math.round(value * 32767), true);
      offset += 2;
    }
  }
  return new Uint8Array(buffer);
}

/** Base64 for the command bridge, in chunks so a long file cannot blow the
 *  argument limit of String.fromCharCode. */
export function toBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let index = 0; index < bytes.length; index += chunk) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunk));
  }
  return btoa(binary);
}

/** A dB value as a short label: "+3.0 dB", "0.0 dB", "-inf". */
export function formatDb(db: number): string {
  if (!Number.isFinite(db) || db <= -60) return "-inf dB";
  const rounded = Math.round(db * 10) / 10;
  return `${rounded > 0 ? "+" : ""}${rounded.toFixed(1)} dB`;
}

/** Milliseconds as a short label. */
export function formatMs(ms: number): string {
  if (ms >= 1000) return `${(ms / 1000).toFixed(2)} s`;
  return `${Math.round(ms)} ms`;
}
