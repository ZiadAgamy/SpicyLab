//! Project model, media import (Symphonia) and WAV storage.

use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

pub const PEAK_BUCKETS: usize = 2048;
/// Project file schema. 1 = the first on-disk format, 2 = relative media paths
/// plus a hash per sample.
pub const SCHEMA: u32 = 2;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MediaAsset {
    pub id: String,
    pub name: String,
    /// Absolute path while the project is open; not what is stored on disk.
    #[serde(default)]
    pub path: String,
    /// Path stored in the project file, relative to the project itself.
    #[serde(default)]
    pub relative_path: String,
    /// sha256 of the stored file, so a changed or missing sample is caught.
    #[serde(default)]
    pub sha256: String,
    #[serde(default)]
    pub byte_size: u64,
    pub source_rate: u32,
    pub duration_sec: f64,
    /// [min, max] pairs for the waveform drawing.
    pub peaks: Vec<[f32; 2]>,
    /// Set on load when the file is gone or no longer matches its hash.
    #[serde(default)]
    pub missing: bool,
    #[serde(default)]
    pub changed: bool,
}

fn default_gain() -> f32 {
    1.0
}

fn default_schema() -> u32 {
    1
}

/// sha256 of a file, hex encoded.
pub fn file_sha256(path: &Path) -> Result<String, String> {
    use sha2::{Digest, Sha256};
    let bytes = std::fs::read(path).map_err(|e| format!("cannot read {}: {e}", path.display()))?;
    let mut hasher = Sha256::new();
    hasher.update(&bytes);
    Ok(format!("{:x}", hasher.finalize()))
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Filter {
    pub enabled: bool,
    pub cutoff_hz: f32,
    pub resonance: f32,
}

impl Default for Filter {
    fn default() -> Self {
        Self {
            enabled: false,
            cutoff_hz: 12_000.0,
            resonance: 0.7,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Delay {
    pub enabled: bool,
    pub time_ms: f32,
    pub feedback: f32,
    pub mix: f32,
}

impl Default for Delay {
    fn default() -> Self {
        Self {
            enabled: false,
            time_ms: 250.0,
            feedback: 0.3,
            mix: 0.25,
        }
    }
}

/// One point on an automation lane: a value at a beat.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AutomationPoint {
    pub beat: f64,
    pub value: f32,
}

/// A lane of automation for one parameter. Only "gain" and "pan" are followed
/// today; an unknown parameter is kept in the file untouched.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AutomationLane {
    pub param: String,
    #[serde(default)]
    pub points: Vec<AutomationPoint>,
}

/// One effect in a channel's chain: which effect, whether it is on, and its
/// named parameters. The engine reads them by name, so adding a parameter to an
/// effect never needs a schema change.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FxSlot {
    pub kind: String,
    #[serde(default = "default_on")]
    pub enabled: bool,
    #[serde(default)]
    pub params: std::collections::BTreeMap<String, f32>,
}

fn default_on() -> bool {
    true
}

fn default_auto_param() -> String {
    "gain".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Sample {
    pub media_id: String,
    /// The note the sample sounds at its own speed (60 is C4).
    #[serde(default = "default_root")]
    pub root_note: u8,
}

fn default_root() -> u8 {
    60
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Synth {
    /// "sine", "saw" or "square"
    pub wave: String,
    pub attack_ms: f32,
    pub decay_ms: f32,
    pub sustain: f32,
    pub release_ms: f32,
    pub gain: f32,
    pub octave: i32,
    /// How far the second oscillator is detuned from the first, in cents. This
    /// and the three below are what separate SpicyLab's own instruments from
    /// one another; an old project with none of them plays as it did.
    #[serde(default)]
    pub detune_cents: f32,
    /// Level of the sub oscillator an octave down, 0..1.
    #[serde(default)]
    pub sub: f32,
    /// Level of the voice's own noise, 0..1.
    #[serde(default)]
    pub noise: f32,
    /// Low-pass cutoff in Hz; 0 leaves the tone untouched.
    #[serde(default)]
    pub cutoff_hz: f32,
    /// How far the envelope opens the filter, 0..1.
    #[serde(default)]
    pub cutoff_env: f32,
}

impl Default for Synth {
    fn default() -> Self {
        Self {
            wave: "sine".to_string(),
            attack_ms: 8.0,
            decay_ms: 140.0,
            sustain: 0.65,
            release_ms: 240.0,
            gain: 0.7,
            octave: 0,
            detune_cents: 0.0,
            sub: 0.0,
            noise: 0.0,
            cutoff_hz: 0.0,
            cutoff_env: 0.0,
        }
    }
}

/// A VST3 plugin sitting on a channel, as the project file stores it.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VstRef {
    pub path: String,
    pub name: String,
    #[serde(default)]
    pub uid: String,
    #[serde(default)]
    pub instrument: bool,
    #[serde(default = "default_on")]
    pub enabled: bool,
    /// Parameter values by id, so the panel shows what was set last time.
    #[serde(default)]
    pub params: std::collections::BTreeMap<String, f32>,
    /// The plugin's own state blob, hex encoded.
    #[serde(default)]
    pub state: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct Track {
    pub id: String,
    pub name: String,
    /// "audio" or "instrument"
    pub kind: String,
    pub color: String,
    pub muted: bool,
    pub solo: bool,
    pub height: u32,
    #[serde(default = "default_gain")]
    pub gain: f32,
    pub pan: f32,
    pub filter: Filter,
    pub delay: Delay,
    pub synth: Synth,
    /// Some when this instrument plays a sample instead of the oscillator.
    #[serde(default)]
    pub sample: Option<Sample>,
    /// The built-in effects on this channel, in processing order.
    #[serde(default)]
    pub fx: Vec<FxSlot>,
    /// Automation lanes for this channel.
    #[serde(default)]
    pub automation: Vec<AutomationLane>,
    /// Whether the arrangement shows this channel's automation lane.
    #[serde(default)]
    pub show_automation: bool,
    /// Which parameter that lane edits: "gain", "attack" or "release".
    #[serde(default = "default_auto_param")]
    pub auto_param: String,
    /// A VST3 plugin on this channel, when one is loaded.
    #[serde(default)]
    pub vst: Option<VstRef>,
    /// Some when this channel is a bus: it has no clips of its own and sums
    /// whatever plays into it.
    #[serde(default)]
    pub bus: bool,
    /// The bus this channel plays into; absent means the master.
    #[serde(default)]
    pub output: Option<String>,
    /// Extra feeds into other buses, on top of the main output.
    #[serde(default)]
    pub sends: Vec<Send>,
    /// Set while the channel is frozen: a render of it plays in place of its
    /// clips, so its instrument and effects stop costing anything.
    #[serde(default)]
    pub frozen: bool,
    /// The clips taken off the channel when it was frozen, put back on unfreeze.
    #[serde(default)]
    pub frozen_clips: Vec<Clip>,
}

/// One extra feed from a channel into a bus, at its own level.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Send {
    /// The bus track this send plays into.
    pub to: String,
    /// 0..1, applied on top of the channel's own fader.
    #[serde(default = "default_send_level")]
    pub level: f32,
}

fn default_send_level() -> f32 {
    1.0
}

impl Default for Track {
    fn default() -> Self {
        Self {
            id: String::new(),
            name: "Track".to_string(),
            kind: "audio".to_string(),
            color: "#ff8a3d".to_string(),
            muted: false,
            solo: false,
            height: 96,
            gain: 1.0,
            pan: 0.0,
            filter: Filter::default(),
            delay: Delay::default(),
            synth: Synth::default(),
            sample: None,
            fx: Vec::new(),
            automation: Vec::new(),
            show_automation: false,
            auto_param: default_auto_param(),
            vst: None,
            bus: false,
            output: None,
            sends: Vec::new(),
            frozen: false,
            frozen_clips: Vec::new(),
        }
    }
}

/// One note inside a MIDI clip.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Note {
    pub id: String,
    /// MIDI note number, 60 is C4.
    pub pitch: u8,
    /// Beats from the clip start.
    pub start: f64,
    /// Held length in beats.
    pub length: f64,
    #[serde(default = "default_velocity")]
    pub velocity: f32,
}

fn default_velocity() -> f32 {
    0.8
}

fn default_clip_kind() -> String {
    "audio".to_string()
}

/// The envelope a clip is played with: a level that rises over the attack,
/// falls to the sustain level over the decay, holds there, and falls to silence
/// over the release at the end of the clip. All four are absent by default,
/// which is a flat, untouched clip.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct ClipEnv {
    pub attack_ms: f32,
    pub decay_ms: f32,
    /// Level held after the decay, 0..1 of the clip's own gain.
    pub sustain: f32,
    pub release_ms: f32,
}

impl Default for ClipEnv {
    fn default() -> Self {
        Self {
            attack_ms: 0.0,
            decay_ms: 0.0,
            sustain: 1.0,
            release_ms: 0.0,
        }
    }
}

impl ClipEnv {
    /// True when the envelope would change anything at all.
    pub fn active(&self) -> bool {
        self.attack_ms > 0.5
            || self.decay_ms > 0.5
            || (self.sustain - 1.0).abs() > 0.001
            || self.release_ms > 0.5
    }
}

fn default_pitch_mode() -> String {
    "keep".to_string()
}

/// One recorded attempt at the same part. A clip keeps them all and plays the
/// one that is chosen, so the best of several can be picked without losing any.
#[derive(Clone, Debug, Default, PartialEq, serde::Serialize, serde::Deserialize)]
pub struct Take {
    pub media_id: String,
    #[serde(default)]
    pub name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Clip {
    pub id: String,
    pub track_id: String,
    pub media_id: String,
    pub name: String,
    /// Timeline position, in beats from the project start.
    pub start_beat: f64,
    /// Offset into the media where the clip starts, in seconds.
    pub source_offset_sec: f64,
    /// Playable length in seconds (after trimming).
    pub duration_sec: f64,
    pub gain: f32,
    /// "audio" plays a media file, "midi" plays the notes below.
    #[serde(default = "default_clip_kind")]
    pub kind: String,
    /// Length in beats. MIDI clips are measured in beats, audio in seconds.
    #[serde(default)]
    pub length_beats: f64,
    #[serde(default)]
    pub notes: Vec<Note>,
    /// How much longer this clip plays than its source. 2.0 is twice as long.
    #[serde(default = "default_stretch")]
    pub stretch: f32,
    /// "stretch" keeps the pitch, "resample" moves it with the speed.
    #[serde(default = "default_stretch_mode")]
    pub mode: String,
    /// Follow the project tempo, using the clip's own tempo as the reference.
    #[serde(default)]
    pub follow_tempo: bool,
    /// The tempo the source was recorded at.
    #[serde(default)]
    pub source_tempo: f64,
    /// Every take of this part, oldest first. Empty means the clip plays its
    /// own media and there is only one version of it.
    #[serde(default)]
    pub takes: Vec<Take>,
    /// Which take is heard, as an index into `takes`.
    #[serde(default)]
    pub active_take: usize,
    /// The level envelope the clip is played with, when it has one.
    #[serde(default)]
    pub env: Option<ClipEnv>,
    /// Pitch shift in semitones. 0 plays the source as it is.
    #[serde(default)]
    pub pitch: f32,
    /// "keep" holds the clip's length while the pitch moves; "length" lets the
    /// clip get shorter as the pitch goes up, the way a tape does.
    #[serde(default = "default_pitch_mode")]
    pub pitch_mode: String,
}

impl Clip {
    /// The media this clip plays: the chosen take when it has takes.
    pub fn playing_media(&self) -> &str {
        self.takes
            .get(self.active_take)
            .map(|take| take.media_id.as_str())
            .unwrap_or(&self.media_id)
    }
}

impl Default for Clip {
    fn default() -> Self {
        Self {
            id: String::new(),
            track_id: String::new(),
            media_id: String::new(),
            name: String::new(),
            start_beat: 0.0,
            source_offset_sec: 0.0,
            duration_sec: 0.0,
            gain: 1.0,
            kind: "audio".to_string(),
            length_beats: 0.0,
            notes: Vec::new(),
            stretch: 1.0,
            mode: "stretch".to_string(),
            follow_tempo: false,
            source_tempo: 0.0,
            takes: Vec::new(),
            active_take: 0,
            env: None,
            pitch: 0.0,
            pitch_mode: "keep".to_string(),
        }
    }
}

fn default_stretch() -> f32 {
    1.0
}

fn default_time_sig() -> [u32; 2] {
    [4, 4]
}

fn default_stretch_mode() -> String {
    "stretch".to_string()
}

/// A tempo that starts at a beat and holds until the next change. A project
/// with none of these plays at its own tempo from the start.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TempoChange {
    pub beat: f64,
    pub bpm: f64,
}

/// A named stretch of the arrangement, like a verse or a chorus.
#[derive(Clone, Debug, Default, PartialEq, serde::Serialize, serde::Deserialize)]
pub struct Section {
    pub start: f64,
    pub end: f64,
    #[serde(default)]
    pub name: String,
}

/// A named point in the arrangement, for finding a part of a song.
#[derive(Clone, Debug, Default, PartialEq, serde::Serialize, serde::Deserialize)]
pub struct Marker {
    pub beat: f64,
    #[serde(default)]
    pub name: String,
}

/// What the song is called and who made it. Written into exported files so a
/// mix handed on still says what it is.
#[derive(Clone, Debug, Default, PartialEq, serde::Serialize, serde::Deserialize)]
pub struct ProjectMeta {
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub artist: String,
    #[serde(default)]
    pub album: String,
    #[serde(default)]
    pub genre: String,
    /// A cover image on disk, embedded into files that can carry one.
    #[serde(default)]
    pub cover: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Project {
    #[serde(default = "default_schema")]
    pub schema: u32,
    pub name: String,
    /// Title, artist, album, genre and cover, for the exported files.
    #[serde(default)]
    pub meta: ProjectMeta,
    /// Named points in the arrangement, in any order.
    #[serde(default)]
    pub markers: Vec<Marker>,
    /// Named stretches of the arrangement, in any order.
    #[serde(default)]
    pub sections: Vec<Section>,
    pub tempo: f64,
    /// Tempo changes after the start, in any order. Empty means one tempo.
    #[serde(default)]
    pub tempo_changes: Vec<TempoChange>,
    /// Project meter: beats per bar, and the note value that gets one beat.
    /// Absent in older files, which are all 4/4.
    #[serde(default = "default_time_sig")]
    pub time_sig: [u32; 2],
    pub tracks: Vec<Track>,
    pub clips: Vec<Clip>,
    pub media: Vec<MediaAsset>,
    #[serde(default = "default_gain")]
    pub master_gain: f32,
    /// Effects on the master bus, in processing order.
    #[serde(default)]
    pub master_fx: Vec<FxSlot>,
    /// A VST3 plugin on the master bus, when one is loaded.
    #[serde(default)]
    pub master_vst: Option<VstRef>,
}

impl Default for Project {
    fn default() -> Self {
        Self {
            schema: SCHEMA,
            name: "Untitled project".to_string(),
            meta: ProjectMeta::default(),
            markers: Vec::new(),
            sections: Vec::new(),
            tempo: 120.0,
            tempo_changes: Vec::new(),
            time_sig: [4, 4],
            tracks: Vec::new(),
            clips: Vec::new(),
            media: Vec::new(),
            master_gain: 1.0,
            master_fx: Vec::new(),
            master_vst: None,
        }
    }
}

/// Decoded audio, mono, at the engine sample rate.
pub struct Decoded {
    pub samples: Vec<f32>,
    pub peaks: Vec<[f32; 2]>,
    pub duration_sec: f64,
}

pub fn project_dir() -> PathBuf {
    let home = std::env::var("HOME").unwrap_or_else(|_| ".".to_string());
    PathBuf::from(home).join(".spicylab")
}

pub fn media_dir() -> PathBuf {
    project_dir().join("media")
}

fn peak_scan(samples: &[f32], buckets: usize) -> Vec<[f32; 2]> {
    if samples.is_empty() {
        return Vec::new();
    }
    let buckets = buckets.min(samples.len()).max(1);
    let size = (samples.len() as f64 / buckets as f64).ceil() as usize;
    let mut out = Vec::with_capacity(buckets);
    for chunk in samples.chunks(size.max(1)) {
        let mut lo = 0.0f32;
        let mut hi = 0.0f32;
        for &s in chunk {
            if s < lo {
                lo = s;
            }
            if s > hi {
                hi = s;
            }
        }
        out.push([lo, hi]);
    }
    out
}

fn to_mono(channels: usize, frame: &[f32]) -> f32 {
    if channels <= 1 {
        return frame[0];
    }
    frame.iter().take(channels).sum::<f32>() / channels as f32
}

/// Decode any Symphonia-supported file to mono f32 at `target_rate`.
pub fn decode_file(path: &Path, target_rate: u32) -> Result<Decoded, String> {
    use symphonia::core::audio::SampleBuffer;
    use symphonia::core::codecs::DecoderOptions;
    use symphonia::core::errors::Error as SymError;
    use symphonia::core::formats::FormatOptions;
    use symphonia::core::io::MediaSourceStream;
    use symphonia::core::meta::MetadataOptions;
    use symphonia::core::probe::Hint;

    let file =
        std::fs::File::open(path).map_err(|e| format!("cannot open {}: {e}", path.display()))?;
    let mss = MediaSourceStream::new(Box::new(file), Default::default());
    let mut hint = Hint::new();
    if let Some(ext) = path.extension().and_then(|e| e.to_str()) {
        hint.with_extension(ext);
    }

    let probed = symphonia::default::get_probe()
        .format(
            &hint,
            mss,
            &FormatOptions::default(),
            &MetadataOptions::default(),
        )
        .map_err(|e| format!("unsupported or damaged file: {e}"))?;
    let mut format = probed.format;

    let track = format
        .default_track()
        .ok_or_else(|| "no audio track in this file".to_string())?;
    let track_id = track.id;
    let source_rate = track
        .codec_params
        .sample_rate
        .ok_or_else(|| "file does not declare a sample rate".to_string())?;
    let mut decoder = symphonia::default::get_codecs()
        .make(&track.codec_params, &DecoderOptions::default())
        .map_err(|e| format!("no decoder for this file: {e}"))?;

    let mut mono: Vec<f32> = Vec::new();
    loop {
        let packet = match format.next_packet() {
            Ok(packet) => packet,
            Err(SymError::IoError(e)) if e.kind() == std::io::ErrorKind::UnexpectedEof => break,
            Err(SymError::ResetRequired) => break,
            Err(e) => return Err(format!("read error: {e}")),
        };
        if packet.track_id() != track_id {
            continue;
        }
        match decoder.decode(&packet) {
            Ok(decoded) => {
                let spec = *decoded.spec();
                let channels = spec.channels.count();
                let mut buf = SampleBuffer::<f32>::new(decoded.capacity() as u64, spec);
                buf.copy_interleaved_ref(decoded);
                for frame in buf.samples().chunks(channels) {
                    mono.push(to_mono(channels, frame));
                }
            }
            Err(SymError::DecodeError(_)) => continue,
            Err(e) => return Err(format!("decode error: {e}")),
        }
    }

    if mono.is_empty() {
        return Err("file decoded to zero samples".to_string());
    }

    // Linear resample to the engine rate so playback is a straight read.
    let samples = if source_rate == target_rate {
        mono
    } else {
        let ratio = target_rate as f64 / source_rate as f64;
        let out_len = (mono.len() as f64 * ratio).floor() as usize;
        let mut out = Vec::with_capacity(out_len);
        for i in 0..out_len {
            let pos = i as f64 / ratio;
            let idx = pos.floor() as usize;
            let frac = (pos - idx as f64) as f32;
            let a = mono.get(idx).copied().unwrap_or(0.0);
            let b = mono.get(idx + 1).copied().unwrap_or(a);
            out.push(a + (b - a) * frac);
        }
        out
    };

    Ok(Decoded {
        peaks: peak_scan(&samples, PEAK_BUCKETS),
        duration_sec: samples.len() as f64 / target_rate as f64,
        samples,
    })
}

/// Write mono f32 samples as a 32-bit float WAV the project owns.
pub fn write_wav_f32(path: &Path, sample_rate: u32, samples: &[f32]) -> Result<(), String> {
    use std::io::Write;
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)
            .map_err(|e| format!("cannot create {}: {e}", parent.display()))?;
    }
    let file = std::fs::File::create(path)
        .map_err(|e| format!("cannot write {}: {e}", path.display()))?;
    let mut out = std::io::BufWriter::new(file);
    let data_len = (samples.len() * 4) as u32;
    let mut write = |bytes: &[u8]| -> Result<(), String> {
        out.write_all(bytes)
            .map_err(|e| format!("cannot write {}: {e}", path.display()))
    };
    write(b"RIFF")?;
    write(&(36 + data_len).to_le_bytes())?;
    write(b"WAVEfmt ")?;
    write(&16u32.to_le_bytes())?;
    write(&3u16.to_le_bytes())?; // IEEE float
    write(&1u16.to_le_bytes())?; // mono
    write(&sample_rate.to_le_bytes())?;
    write(&(sample_rate * 4).to_le_bytes())?;
    write(&4u16.to_le_bytes())?;
    write(&32u16.to_le_bytes())?;
    write(b"data")?;
    write(&data_len.to_le_bytes())?;
    for s in samples {
        write(&s.to_le_bytes())?;
    }
    Ok(())
}

/// Read back a mono f32 WAV written by `write_wav_f32`.
pub fn read_wav_f32(path: &Path) -> Result<(Vec<f32>, u32), String> {
    let bytes = std::fs::read(path).map_err(|e| format!("cannot read {}: {e}", path.display()))?;
    if bytes.len() < 44 || &bytes[0..4] != b"RIFF" || &bytes[8..12] != b"WAVE" {
        return Err("not a WAV file".to_string());
    }
    let mut pos = 12usize;
    let mut rate = 44_100u32;
    let mut channels = 1u16;
    let mut bits = 32u16;
    let mut format = 3u16;
    let mut data: Option<&[u8]> = None;
    while pos + 8 <= bytes.len() {
        let id = &bytes[pos..pos + 4];
        let size =
            u32::from_le_bytes([bytes[pos + 4], bytes[pos + 5], bytes[pos + 6], bytes[pos + 7]])
                as usize;
        let body = pos + 8;
        if id == b"fmt " && body + 16 <= bytes.len() {
            format = u16::from_le_bytes([bytes[body], bytes[body + 1]]);
            channels = u16::from_le_bytes([bytes[body + 2], bytes[body + 3]]);
            rate = u32::from_le_bytes([
                bytes[body + 4],
                bytes[body + 5],
                bytes[body + 6],
                bytes[body + 7],
            ]);
            bits = u16::from_le_bytes([bytes[body + 14], bytes[body + 15]]);
        } else if id == b"data" {
            let end = (body + size).min(bytes.len());
            data = Some(&bytes[body..end]);
        }
        pos = body + size + (size & 1);
    }
    let data = data.ok_or_else(|| "no data chunk".to_string())?;
    let mut samples = Vec::new();
    if format == 3 && bits == 32 {
        for chunk in data.chunks_exact(4) {
            samples.push(f32::from_le_bytes([chunk[0], chunk[1], chunk[2], chunk[3]]));
        }
    } else if bits == 16 {
        for chunk in data.chunks_exact(2) {
            let v = i16::from_le_bytes([chunk[0], chunk[1]]);
            samples.push(v as f32 / 32768.0);
        }
    } else {
        return Err("unsupported WAV encoding".to_string());
    }
    if channels > 1 {
        samples = samples
            .chunks(channels as usize)
            .map(|frame| frame.iter().sum::<f32>() / channels as f32)
            .collect();
    }
    Ok((samples, rate))
}

/// A project's tempos laid out over the timeline: the tempo in force from a
/// beat, in order. The engine keeps a copy of this in its snapshot so the audio
/// thread never has to lock the project.
#[derive(Debug, Clone)]
pub struct TempoMap {
    segments: Vec<(f64, f64)>,
}

impl Default for TempoMap {
    fn default() -> Self {
        Self {
            segments: vec![(0.0, 120.0)],
        }
    }
}

impl TempoMap {
    /// Build the map from a project tempo and its changes. A change at or
    /// before the start is ignored, and one landing on another replaces it.
    pub fn new(tempo: f64, changes: &[TempoChange]) -> Self {
        let mut segments: Vec<(f64, f64)> = vec![(0.0, tempo.clamp(20.0, 300.0))];
        let mut sorted: Vec<&TempoChange> = changes.iter().collect();
        sorted.sort_by(|a, b| {
            a.beat
                .partial_cmp(&b.beat)
                .unwrap_or(std::cmp::Ordering::Equal)
        });
        for change in sorted {
            if change.beat <= 0.0 || !(change.bpm > 0.0) {
                continue;
            }
            let bpm = change.bpm.clamp(20.0, 300.0);
            match segments.last_mut() {
                Some(last) if (last.0 - change.beat).abs() < 1e-9 => last.1 = bpm,
                _ => segments.push((change.beat, bpm)),
            }
        }
        Self { segments }
    }

    /// The segments in order, each one starting at a beat.
    pub fn segments(&self) -> &[(f64, f64)] {
        &self.segments
    }

    /// The tempo playing at this beat.
    pub fn tempo_at(&self, beat: f64) -> f64 {
        let mut bpm = self.segments.first().map(|s| s.1).unwrap_or(120.0);
        for (start, value) in self.segments.iter() {
            if beat + 1e-9 >= *start {
                bpm = *value;
            } else {
                break;
            }
        }
        bpm
    }

    /// How many seconds from the start of the timeline this beat falls at.
    pub fn seconds_at(&self, beat: f64) -> f64 {
        if beat <= 0.0 {
            return 0.0;
        }
        let mut seconds = 0.0f64;
        let mut from = 0.0f64;
        let mut bpm = self.segments.first().map(|s| s.1).unwrap_or(120.0);
        for (start, value) in self.segments.iter() {
            if beat <= *start {
                break;
            }
            seconds += (start - from) * 60.0 / bpm;
            from = *start;
            bpm = *value;
        }
        seconds + (beat - from) * 60.0 / bpm
    }

    /// The beat that falls this many seconds into the timeline.
    pub fn beat_at(&self, seconds: f64) -> f64 {
        let mut elapsed = 0.0f64;
        for (index, (start, bpm)) in self.segments.iter().enumerate() {
            let span = self
                .segments
                .get(index + 1)
                .map(|next| next.0 - start)
                .unwrap_or(f64::INFINITY);
            let length = span * 60.0 / bpm;
            if seconds <= elapsed + length {
                return start + (seconds - elapsed) * bpm / 60.0;
            }
            elapsed += length;
        }
        self.segments.last().map(|(start, _)| *start).unwrap_or(0.0)
    }
}

impl Project {
    /// This project's tempos as a map the engine can carry.
    pub fn tempo_map(&self) -> TempoMap {
        TempoMap::new(self.tempo, &self.tempo_changes)
    }

    /// The tempo segments in order: the project's own tempo from beat 0, then
    /// every change after it. A change at or before the start is ignored, and a
    /// change landing on another one replaces it.
    pub fn tempo_segments(&self) -> Vec<(f64, f64)> {
        self.tempo_map().segments().to_vec()
    }

    /// The tempo playing at this beat.
    pub fn tempo_at(&self, beat: f64) -> f64 {
        self.tempo_map().tempo_at(beat)
    }

    /// How many seconds from the start of the timeline this beat falls at.
    pub fn seconds_at(&self, beat: f64) -> f64 {
        self.tempo_map().seconds_at(beat)
    }

    /// The beat that falls this many seconds into the timeline.
    pub fn beat_at(&self, seconds: f64) -> f64 {
        self.tempo_map().beat_at(seconds)
    }
}

#[cfg(test)]
mod tempo_tests {
    use super::*;

    fn song(tempo: f64, changes: Vec<(f64, f64)>) -> Project {
        let mut project = Project::default();
        project.tempo = tempo;
        project.tempo_changes = changes
            .into_iter()
            .map(|(beat, bpm)| TempoChange { beat, bpm })
            .collect();
        project
    }

    #[test]
    fn one_tempo_reads_the_same_both_ways() {
        let project = song(120.0, Vec::new());
        // Two beats at 120 is one second, and eight beats is four.
        assert!((project.seconds_at(2.0) - 1.0).abs() < 1e-9);
        assert!((project.seconds_at(8.0) - 4.0).abs() < 1e-9);
        assert!((project.beat_at(1.0) - 2.0).abs() < 1e-9);
        assert!((project.beat_at(4.0) - 8.0).abs() < 1e-9);
    }

    #[test]
    fn a_tempo_change_moves_the_seconds() {
        // 120 for the first four beats (two seconds), then 60 after that.
        let project = song(120.0, vec![(4.0, 60.0)]);
        assert!((project.seconds_at(4.0) - 2.0).abs() < 1e-9);
        assert!((project.seconds_at(8.0) - 6.0).abs() < 1e-9);
        assert!((project.beat_at(2.0) - 4.0).abs() < 1e-9);
        assert!((project.beat_at(6.0) - 8.0).abs() < 1e-9);
        assert!((project.tempo_at(3.9) - 120.0).abs() < 1e-9);
        assert!((project.tempo_at(4.1) - 60.0).abs() < 1e-9);
    }

    #[test]
    fn changes_out_of_order_still_read_in_order() {
        let project = song(100.0, vec![(8.0, 90.0), (4.0, 80.0)]);
        let segments = project.tempo_segments();
        assert_eq!(segments.len(), 3);
        assert!((segments[1].0 - 4.0).abs() < 1e-9);
        assert!((segments[2].0 - 8.0).abs() < 1e-9);
        // 100 for four beats, 80 for four, then 90.
        assert!((project.seconds_at(12.0) - (4.0 * 0.6 + 4.0 * 0.75 + 4.0 * 60.0 / 90.0)).abs() < 1e-9);
    }
}
