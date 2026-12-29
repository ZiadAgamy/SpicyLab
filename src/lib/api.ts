import { invoke } from "@tauri-apps/api/core";
import type { MediaAsset, Project } from "./types";

export type EngineStatus = {
  device: string;
  host: string;
  sample_rate: number;
  channels: number;
  period_frames: number;
  headless: boolean;
  paced_by: string;
  alsa_conf: string | null;
  error: string | null;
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
  metronome: boolean;
  /** Beats left in a count-in before recording, 0 when none is running. */
  counting_in: number;
};

export const engineStatus = () => invoke<EngineStatus>("engine_status");
export const transportState = () => invoke<TransportState>("transport_state");
export const play = () => invoke<TransportState>("transport_play");
export const pause = () => invoke<TransportState>("transport_pause");
export const stop = () => invoke<TransportState>("transport_stop");
export const seek = (beats: number) => invoke<TransportState>("seek", { beats });
export const setTempo = (bpm: number) => invoke<TransportState>("set_tempo", { bpm });
export const setTestTone = (on: boolean) => invoke<TransportState>("set_test_tone", { on });
export const setMetronome = (on: boolean) => invoke<TransportState>("set_metronome", { on });

export const projectLoad = () => invoke<Project>("project_load");
/** Freeze a channel, or unfreeze it if it already is. Returns the project. */
export const trackFreeze = (trackId: string) =>
  invoke<Project>("track_freeze", { trackId });

/** Read a MIDI file into the project as instrument channels. */
export const midiImport = () => invoke<Project>("midi_import");

/** Write the project's notes out as a MIDI file; returns the path written. */
export const midiExport = () => invoke<string>("midi_export");
/** The dock tab named on the command line, for layout proofs. */
export const launchTab = () => invoke<string | null>("launch_tab");
/** True when the app was started with --export, for proofs. */
export const launchExport = () => invoke<boolean>("launch_export");
/** True when the app was started with --history-demo, for proofs. */
export const launchHistoryDemo = () => invoke<boolean>("launch_history_demo");
/** True when the app was started with --about, for proofs. */
export const launchAbout = () => invoke<boolean>("launch_about");

// --record-demo: arm, record and stop on launch, for proofs
export const launchRecordDemo = () => invoke<boolean>("launch_record_demo");

// --octave-demo: set the first instrument to +1 octave on launch, for proofs
export const launchOctaveDemo = () => invoke<boolean>("launch_octave_demo");

// --zoom-demo: wheel over the arrangement on launch, for proofs
export const launchZoomDemo = () => invoke<boolean>("launch_zoom_demo");
export const projectOpen = (path: string) => invoke<Project>("project_open", { path });
export const pickProjectFile = () => invoke<string | null>("pick_project_file");
export const pickOpenProject = () => invoke<string | null>("pick_open_project");
export const projectSavePacked = (path: string, project: Project) =>
  invoke<Project>("project_save_packed", { path, project });
export const projectSave = (project: Project) => invoke<Project>("project_save", { project });
/** Start a new project: the file is written at `path` and becomes this one. */
export const projectNew = (path: string, project: Project) =>
  invoke<Project>("project_new", { path, project });
/** Where the new project's file goes; starts in the open project's folder. */
export const pickNewProject = (suggest: string) =>
  invoke<string | null>("pick_new_project", { suggest });
export const importAudio = (path: string) => invoke<MediaAsset>("import_audio", { path });

/** Hand the clip editor's rendered audio (a base64 WAV) to the engine, which
 *  stores it in the project's media folder as a new asset. The sample in the
 *  pack is never touched. */
export const saveEditedAudio = (name: string, wavB64: string) =>
  invoke<MediaAsset>("save_edited_audio", { name, wavB64 });

/** A sample file that ships with the app, read from the samples folder. */
export type SampleEntry = { pack: string; name: string; path: string; bytes: number };
export const listSamples = () => invoke<SampleEntry[]>("list_samples");
export const pickAudioFile = () => invoke<string | null>("pick_audio_file");
export const pickExportPath = (format: string) =>
  invoke<string | null>("pick_export_path", { format });
export const exportAudio = (path: string, format: string, bitDepth: number, bitrateKbps: number) =>
  invoke<string>("export_audio", { path, format, bitDepth, bitrateKbps });
export const setLoop = (on: boolean, startBeat: number, endBeat: number) =>
  invoke<void>("set_loop", { on, startBeat, endBeat });
export const loopRegion = () => invoke<[boolean, number, number]>("loop_region");

export const exportStems = (path: string, format: string, bitDepth: number, bitrateKbps: number) =>
  invoke<string>("export_stems", { path, format, bitDepth, bitrateKbps });

export type MixerState = {
  master_peak_db: number;
  tracks: { id: string; peak_db: number }[];
};

export const mixerState = () => invoke<MixerState>("mixer_state");

export type VstInfo = {
  path: string;
  name: string;
  vendor: string;
  category: string;
  uid: string;
  instrument: boolean;
  has_gui: boolean;
  has_midi_in: boolean;
};

export type VstParam = {
  id: number;
  name: string;
  value: number;
  default: number;
  unit: string;
  steps: number;
  bypass: boolean;
  shown: string;
};

/** Every VST3 plugin in ~/.vst3 and /usr/lib/vst3. */
export const vstScan = () => invoke<VstInfo[]>("vst_scan");

/** One folder the scan looked in, and how many plugins it found there. */
export type ScanFolder = { path: string; exists: boolean; found: number };

/** What a scan found, and every folder it looked in. */
export type ScanReport = { folders: ScanFolder[]; plugins: VstInfo[] };

/** Scan the platform folders, the installer's folder and any the user added. */
export const vstScanReport = () => invoke<ScanReport>("vst_scan_report");

/** Pick one more folder to scan, keep it, and rescan. */
export const vstAddFolder = () => invoke<ScanReport>("vst_add_folder");
/** Load a plugin onto a channel ("master" or a track id). */
export const vstAdd = (channel: string, path: string) =>
  invoke<VstParam[]>("vst_add", { channel, path });
export const vstRemove = (channel: string) => invoke<void>("vst_remove", { channel });
export const vstInfo = (channel: string) => invoke<VstInfo | null>("vst_info", { channel });
export const vstParams = (channel: string) => invoke<VstParam[]>("vst_params", { channel });
export const vstSetParam = (channel: string, id: number, value: number) =>
  invoke<void>("vst_set_param", { channel, id, value });
export const vstSetEnabled = (channel: string, on: boolean) =>
  invoke<void>("vst_set_enabled", { channel, on });

export type InputInfo = { device: string; channels: number; sample_rate: number };
export type RecordedTake = {
  path: string;
  name: string;
  track_id: string;
  start_beat: number;
  duration_sec: number;
  sample_rate: number;
  peak: number;
};

/** The capture device, or null when the machine has none. */
export const inputInfo = () => invoke<InputInfo | null>("input_info");
/** Every capture device the machine offers, by name. */
export const listInputDevices = () => invoke<string[]>("list_input_devices");
/** Switch the capture device. null means the system default. */
export const setInputDevice = (name: string | null) =>
  invoke<InputInfo | null>("set_input_device", { name });
/** Every playback device the machine offers, by name. */
export const listOutputDevices = () => invoke<string[]>("list_output_devices");
/** A one-line note when the chosen output device had to be replaced. */
export const audioNotice = () => invoke<string | null>("audio_notice");
/** Save the output device and buffer size; the engine applies it on next start. */
export const saveAudioSettings = (device: string | null, buffer: number) =>
  invoke<void>("save_audio_settings", { device, buffer });
export const recordStart = (trackId: string, countInBars = 0) =>
  invoke<void>("record_start", { trackId, countInBars });
export const cancelCountIn = () => invoke<void>("cancel_count_in");
/** Download the published build and restart into it. */
export const updateApply = (url: string) => invoke<void>("update_apply", { url });
/** Open the release page in the system browser, for builds that update by hand. */
export const openReleasePage = (url: string) =>
  invoke<void>("open_release_page", { url });
export const recordStop = () => invoke<RecordedTake>("record_stop");
export const noteOn = (trackId: string, note: number) =>
  invoke<void>("note_on", { trackId, note });
export const noteOff = (trackId: string, note: number) =>
  invoke<void>("note_off", { trackId, note });
export const setMasterGain = (gain: number) => invoke<void>("set_master_gain", { gain });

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

/** Hardware MIDI input: the machine's sequencer ports. */
export const midiPorts = () => invoke<string[]>("midi_ports");
/** Listen to one MIDI input port. Notes arrive as `midi-note` events. */
export const midiConnect = (port: string) => invoke<string>("midi_connect", { port });
export const midiDisconnect = () => invoke<void>("midi_disconnect");
/** A note with the velocity it was played at, 0-127. */
export const noteOnVel = (trackId: string, note: number, velocity: number) =>
  invoke<void>("note_on_vel", { trackId, note, velocity });

/** The copy kept beside a project from the save before this one. */
export type BackupInfo = { path: string; when: number };
/** Why a project would not open, and what can be done about it. */
export type OpenFailure = {
  path: string;
  name: string;
  message: string;
  backup: BackupInfo | null;
};
export const projectOpenFailure = () => invoke<OpenFailure | null>("project_open_failure");
/** Put the backup back in place of the project that would not open. */
export const projectRecoverBackup = () => invoke<Project>("project_recover_backup");
export const projectDismissFailure = () => invoke<void>("project_dismiss_failure");

/** Choose the cover picture for the project details. */
export const pickCoverImage = () => invoke<string | null>("pick_cover_image");
