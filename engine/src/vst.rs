//! VST3 plugin hosting: scan the standard folders, load a plugin onto a
//! channel, run it on the audio thread, and keep its parameters and state.

use serde::{Deserialize, Serialize};
use vst3_host::midi::MidiChannel;
use vst3_host::prelude::*;

/// The largest block the mixer ever hands a plugin.
pub const MAX_BLOCK: usize = 2048;

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct VstInfo {
    pub path: String,
    pub name: String,
    pub vendor: String,
    pub category: String,
    pub uid: String,
    pub instrument: bool,
    pub has_gui: bool,
    pub has_midi_in: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct VstParam {
    pub id: u32,
    pub name: String,
    pub value: f64,
    pub default: f64,
    pub unit: String,
    pub steps: i32,
    pub bypass: bool,
    /// The value as the plugin itself writes it, units included.
    pub shown: String,
}

fn info_from(info: PluginInfo) -> VstInfo {
    let lower = info.category.to_lowercase();
    VstInfo {
        path: info.path.to_string_lossy().to_string(),
        name: info.name,
        vendor: info.vendor,
        category: info.category,
        uid: info.uid,
        instrument: lower.contains("instrument") || info.audio_inputs == 0,
        has_gui: info.has_gui,
        has_midi_in: info.has_midi_input,
    }
}

/// One folder the scanner looked in, and how many plugins it found there.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct ScanFolder {
    pub path: String,
    pub exists: bool,
    pub found: usize,
}

/// What a scan found, and where it looked. The folders are reported even when
/// they are missing, so the app can say which one it could not read.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct ScanReport {
    pub folders: Vec<ScanFolder>,
    pub plugins: Vec<VstInfo>,
}

/// The folders this platform keeps VST3 plugins in.
pub fn default_folders() -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    if cfg!(target_os = "windows") {
        if let Ok(program_files) = std::env::var("ProgramFiles") {
            out.push(format!("{program_files}\\Common Files\\VST3"));
        }
        if let Ok(local) = std::env::var("LOCALAPPDATA") {
            out.push(format!("{local}\\Programs\\Common\\VST3"));
        }
    } else if cfg!(target_os = "macos") {
        out.push("/Library/Audio/Plug-Ins/VST3".to_string());
        if let Ok(home) = std::env::var("HOME") {
            out.push(format!("{home}/Library/Audio/Plug-Ins/VST3"));
        }
    } else {
        if let Ok(home) = std::env::var("HOME") {
            out.push(format!("{home}/.vst3"));
        }
        out.push("/usr/lib/vst3".to_string());
        out.push("/usr/local/lib/vst3".to_string());
    }
    out
}

/// Scan the platform folders plus any the user added, and report both.
pub fn scan_report(extra: &[String]) -> ScanReport {
    let mut paths: Vec<String> = Vec::new();
    for item in default_folders().into_iter().chain(extra.iter().cloned()) {
        let trimmed = item.trim().to_string();
        if !trimmed.is_empty() && !paths.contains(&trimmed) {
            paths.push(trimmed);
        }
    }
    let mut folders: Vec<ScanFolder> = Vec::new();
    let mut plugins: Vec<VstInfo> = Vec::new();
    for path in paths {
        let exists = std::path::Path::new(&path).is_dir();
        let mut found = 0;
        if exists {
            if let Ok(list) = vst3_host::simple::discover_plugins_in(&path) {
                for info in list {
                    let item = info_from(info);
                    if !plugins.iter().any(|have| have.uid == item.uid) {
                        plugins.push(item);
                        found += 1;
                    }
                }
            }
        }
        folders.push(ScanFolder { path, exists, found });
    }
    plugins.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
    ScanReport { folders, plugins }
}

/// Every VST3 plugin in the standard folders (`~/.vst3` and `/usr/lib/vst3`).
pub fn scan() -> Vec<VstInfo> {
    scan_report(&[]).plugins
}

pub fn to_hex(bytes: &[u8]) -> String {
    let mut out = String::with_capacity(bytes.len() * 2);
    for byte in bytes {
        out.push_str(&format!("{byte:02x}"));
    }
    out
}

pub fn from_hex(text: &str) -> Option<Vec<u8>> {
    if text.len() % 2 != 0 {
        return None;
    }
    let bytes = text.as_bytes();
    let mut out = Vec::with_capacity(text.len() / 2);
    let mut index = 0;
    while index < bytes.len() {
        let high = (bytes[index] as char).to_digit(16)?;
        let low = (bytes[index + 1] as char).to_digit(16)?;
        out.push((high * 16 + low) as u8);
        index += 2;
    }
    Some(out)
}

/// One loaded plugin. The mixer owns it behind a mutex and processes blocks
/// through it; the app reads and writes parameters through the same handle.
pub struct VstInstance {
    pub info: VstInfo,
    pub enabled: bool,
    plugin: Plugin,
    bufs: AudioBuffers,
    block: usize,
}

impl VstInstance {
    pub fn load(path: &str, sample_rate: f64, block: usize) -> Result<Self, String> {
        let block = block.clamp(64, MAX_BLOCK);
        let mut host = Vst3Host::builder()
            .sample_rate(sample_rate)
            .block_size(block)
            .input_channels(2)
            .output_channels(2)
            .build()
            .map_err(|e| format!("cannot start the plugin host: {e}"))?;
        let mut plugin = host
            .load_plugin(path)
            .map_err(|e| format!("cannot load {path}: {e}"))?;
        let info = info_from(plugin.info().clone());
        plugin
            .start_processing()
            .map_err(|e| format!("cannot start {path}: {e}"))?;
        Ok(Self {
            info,
            enabled: true,
            plugin,
            bufs: AudioBuffers::new(2, 2, block, sample_rate),
            block,
        })
    }

    pub fn params(&self) -> Vec<VstParam> {
        let list = match self.plugin.get_parameters() {
            Ok(list) => list,
            Err(_) => return Vec::new(),
        };
        list.into_iter()
            .map(|p| {
                let shown = self
                    .plugin
                    .format_parameter(p.id, p.value)
                    .unwrap_or_else(|_| format!("{:.2}", p.value));
                VstParam {
                    id: p.id,
                    name: p.name,
                    value: p.value,
                    default: p.default,
                    unit: p.unit,
                    steps: p.step_count,
                    bypass: p.is_bypass,
                    shown,
                }
            })
            .collect()
    }

    pub fn set_param(&mut self, id: u32, value: f64) {
        let _ = self.plugin.set_parameter(id, value.clamp(0.0, 1.0));
    }

    pub fn set_enabled(&mut self, on: bool) {
        self.enabled = on;
    }

    pub fn note_on(&mut self, note: u8, velocity: u8) {
        if let Err(error) = self
            .plugin
            .send_midi_note(note.min(127), velocity.min(127), MidiChannel::Ch1)
        {
            eprintln!("spicylab: vst note failed: {error}");
        }
    }

    pub fn note_off(&mut self, note: u8) {
        let _ = self.plugin.send_midi_note_off(note.min(127), MidiChannel::Ch1);
    }

    pub fn save_state(&self) -> Option<String> {
        self.plugin.save_state().ok().map(|bytes| to_hex(&bytes))
    }

    pub fn load_state(&mut self, state: &str) {
        if let Some(bytes) = from_hex(state) {
            let _ = self.plugin.load_state(&bytes);
        }
    }

    /// Run the plugin over a mono channel. An effect replaces the signal with
    /// what the plugin makes of it; an instrument adds its own sound, because
    /// nothing went in.
    pub fn process_mono(&mut self, mono: &mut [f32], add: bool) {
        if !self.enabled {
            return;
        }
        let total = mono.len();
        let mut done = 0;
        while done < total {
            let frames = (total - done).min(self.block);
            for channel in 0..2 {
                let input = &mut self.bufs.inputs[channel];
                for index in 0..frames {
                    input[index] = if add { 0.0 } else { mono[done + index] };
                }
            }
            self.bufs.block_size = frames;
            if let Err(error) = self.plugin.process_audio(&mut self.bufs) {
                eprintln!("spicylab: vst process failed: {error}");
                return;
            }
            for index in 0..frames {
                let value = (self.bufs.outputs[0][index] + self.bufs.outputs[1][index]) * 0.5;
                if add {
                    mono[done + index] += value;
                } else {
                    mono[done + index] = value;
                }
            }
            done += frames;
        }
    }

    /// Run the plugin over a stereo pair, in place.
    pub fn process_stereo(&mut self, left: &mut [f32], right: &mut [f32]) {
        if !self.enabled {
            return;
        }
        let total = left.len().min(right.len());
        let mut done = 0;
        while done < total {
            let frames = (total - done).min(self.block);
            for index in 0..frames {
                self.bufs.inputs[0][index] = left[done + index];
                self.bufs.inputs[1][index] = right[done + index];
            }
            self.bufs.block_size = frames;
            if self.plugin.process_audio(&mut self.bufs).is_err() {
                return;
            }
            for index in 0..frames {
                left[done + index] = self.bufs.outputs[0][index];
                right[done + index] = self.bufs.outputs[1][index];
            }
            done += frames;
        }
    }
}
