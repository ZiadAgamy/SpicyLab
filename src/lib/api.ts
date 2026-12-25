import { invoke } from "@tauri-apps/api/core";

export type EngineStatus = {
  device: string;
  host: string;
  sample_rate: number;
  channels: number;
  period_frames: number;
  headless: boolean;
  paced_by: string;
  alsa_conf: string | null;
};

export type TransportState = {
  playing: boolean;
  seconds: number;
  beats: number;
  bars: number;
  beat_in_bar: number;
  ticks: number;
  frames: number;
  peak: number;
  peak_db: number;
  tempo: number;
  test_tone: boolean;
};

export const engineStatus = () => invoke<EngineStatus>("engine_status");
export const transportState = () => invoke<TransportState>("transport_state");
export const play = () => invoke<TransportState>("transport_play");
export const stop = () => invoke<TransportState>("transport_stop");
export const setTempo = (bpm: number) => invoke<TransportState>("set_tempo", { bpm });
export const setTestTone = (on: boolean) => invoke<TransportState>("set_test_tone", { on });

export function formatPosition(t: TransportState | null): string {
  const bars = t ? t.bars : 1;
  const beat = t ? t.beat_in_bar : 1;
  const ticks = t ? t.ticks : 0;
  return `${String(bars).padStart(3, "0")}.${beat}.${String(ticks).padStart(3, "0")}`;
}

export function formatClock(t: TransportState | null): string {
  const total = t ? t.seconds : 0;
  const minutes = Math.floor(total / 60);
  const seconds = Math.floor(total % 60);
  const millis = Math.floor((total % 1) * 1000);
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}.${String(
    millis
  ).padStart(3, "0")}`;
}

export function formatDb(db: number): string {
  if (!Number.isFinite(db) || db <= -59.9) return "-inf dB";
  return `${db.toFixed(1)} dB`;
}
