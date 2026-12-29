//! SpicyLab audio engine.
//!
//! Owns the output device, the transport clock, clip playback, the mixer and
//! the real audio callback. The desktop app holds the project model and hands
//! it here; the callback mixes it.
//!
//! Transport position comes from frames the device actually consumed, so the
//! playhead follows audio time rather than a UI animation.

use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use cpal::{BufferSize, FromSample, Sample, SampleFormat, SizedSample, StreamConfig};
use serde::Serialize;
use std::collections::HashMap;
use std::f32::consts::TAU;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

pub mod export;
pub mod fx;
pub mod opus_out;
pub mod pack;
pub mod project;
pub mod smf;
pub mod stretch;
pub mod vst;
use project::{Project, Track};

/// ALSA config used when the machine has no sound card at all.
pub const HEADLESS_ALSA_CONF: &str = include_str!("../alsa/headless-null.conf");

pub const TEST_TONE_HZ: f32 = 440.0;
pub const TEST_TONE_AMP: f32 = 0.125;

/// Quarter-note beats in one bar of `time_sig`: 4/4 is 4, 7/8 is 3.5.
fn beats_per_bar(time_sig: [u32; 2]) -> f64 {
    let num = time_sig[0].max(1) as f64;
    let den = time_sig[1].max(1) as f64;
    num * 4.0 / den
}
const PPQ: f64 = 960.0;
const REQUESTED_PERIOD: u32 = 512;
/// The buffer size the user picked, when they picked one. Read once when the
/// stream is opened, so a change takes effect the next time the engine starts.
static REQUESTED_PERIOD_OVERRIDE: AtomicU32 = AtomicU32::new(0);
/// A one-line explanation of an audio fallback, shown in the setup panel.
static AUDIO_NOTICE: Mutex<Option<String>> = Mutex::new(None);
/// The project file is written by one save at a time. The app saves on every
/// edit, so dragging a fader fires a save per tick; two of them overlapping
/// used to interleave inside the write.
static SAVE_LOCK: Mutex<()> = Mutex::new(());
/// Tells one save's temporary file from the next one's.
static SAVE_TMP: AtomicU64 = AtomicU64::new(0);

/// Hold the save lock until the returned guard is dropped. A panic elsewhere
/// poisons the lock, which must not stop every later save.
fn lock_saves() -> std::sync::MutexGuard<'static, ()> {
    SAVE_LOCK
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

fn requested_period() -> u32 {
    let chosen = REQUESTED_PERIOD_OVERRIDE.load(Ordering::Relaxed);
    if chosen == 0 {
        REQUESTED_PERIOD
    } else {
        chosen
    }
}
const MAX_VOICES: usize = 16;
const DELAY_SECONDS: f32 = 2.0;
/// Ceiling on one take: ten minutes at the capture rate.
const MAX_RECORD_SAMPLES: usize = 44_100 * 600;

#[derive(Debug, Clone, Serialize)]
pub struct EngineStatus {
    pub device: String,
    pub host: String,
    pub sample_rate: u32,
    pub channels: u16,
    pub period_frames: u32,
    pub headless: bool,
    pub paced_by: String,
    pub alsa_conf: Option<String>,
    /// Set when no device could be opened; the app still runs.
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct TransportState {
    pub playing: bool,
    pub seconds: f64,
    pub beats: f64,
    pub bars: u32,
    pub beat_in_bar: u32,
    pub ticks: u32,
    pub frames: u64,
    pub peak: f32,
    pub peak_db: f32,
    pub tempo: f64,
    pub test_tone: bool,
    pub metronome: bool,
    /// Beats left in a count-in, 0 when none is running.
    pub counting_in: u32,
}

#[derive(Debug, Clone, Serialize)]
pub struct TrackLevel {
    pub id: String,
    pub peak_db: f32,
}

#[derive(Debug, Clone, Serialize)]
pub struct InputInfo {
    pub device: String,
    pub channels: u32,
    pub sample_rate: u32,
}

/// One finished take: where the audio is, where it belongs on the timeline.
#[derive(Debug, Clone, Serialize)]
pub struct RecordedTake {
    pub path: String,
    pub name: String,
    pub track_id: String,
    pub start_beat: f64,
    pub duration_sec: f64,
    pub sample_rate: u32,
    /// Highest absolute sample in the take. 0 means the device sent silence.
    pub peak: f32,
}

/// A finished offline render: interleaved stereo at the engine rate.
#[derive(Debug, Clone)]
pub struct Rendered {
    pub samples: Vec<f32>,
    pub sample_rate: u32,
    pub seconds: f64,
}

#[derive(Debug, Clone, Serialize)]
pub struct MixerState {
    pub master_peak_db: f32,
    pub tracks: Vec<TrackLevel>,
}

/// One clip, resolved into timeline terms the callback can use directly.
struct PlayClip {
    start_beat: f64,
    end_beat: f64,
    offset_sec: f64,
    /// Where the clip starts on the timeline, in seconds, from the tempo map.
    start_sec: f64,
    media_id: String,
    gain: f32,
    /// Source seconds consumed per second of timeline. 1.0 plays at its own
    /// speed; a pitch-keeping stretch hands over an already stretched buffer,
    /// so it stays at 1.0.
    rate: f64,
    /// The clip's own envelope, in seconds; a lane can override attack and
    /// release while the clip plays.
    attack_sec: f64,
    decay_sec: f64,
    sustain: f32,
    release_sec: f64,
    /// False when the envelope changes nothing, so the plain path is taken.
    env_active: bool,
}

/// How much longer a clip plays than its source, tempo following included.
fn clip_ratio(clip: &project::Clip, tempo: f64) -> f32 {
    let mut ratio = if clip.stretch.is_finite() && clip.stretch > 0.05 {
        clip.stretch
    } else {
        1.0
    };
    if clip.follow_tempo && clip.source_tempo > 1.0 && tempo > 1.0 {
        ratio *= (tempo / clip.source_tempo) as f32;
    }
    ratio.clamp(0.1, 10.0)
}

/// The pitch multiplier a clip asks for: 2^(semitones/12). A clip in resample
/// mode moves its pitch with its speed instead, so it reports 1 here and the
/// speed does the work.
fn clip_pitch_ratio(clip: &project::Clip) -> f64 {
    if clip.mode == "resample" {
        return 1.0;
    }
    let semitones = if clip.pitch.is_finite() {
        clip.pitch.clamp(-24.0, 24.0) as f64
    } else {
        0.0
    };
    if semitones.abs() < 0.001 {
        return 1.0;
    }
    2f64.powf(semitones / 12.0)
}

/// How long the clip lasts on the timeline, as a multiple of its source
/// seconds: the stretch, plus the shortening a tape-style pitch shift causes.
fn clip_dur_ratio(clip: &project::Clip, tempo: f64) -> f64 {
    let stretch = clip_ratio(clip, tempo) as f64;
    if clip.mode == "resample" || clip.pitch_mode != "length" {
        return stretch;
    }
    (stretch / clip_pitch_ratio(clip)).clamp(0.05, 40.0)
}

/// How much the pitch-keeping buffer has to be stretched so the clip can be
/// played at its new pitch and still last as long as it should. Playing a
/// buffer of length `source * s` at rate `p` lasts `source * s / p` and sounds
/// `p` times higher, so s = duration * p.
fn clip_stretch_for(clip: &project::Clip, tempo: f64) -> f64 {
    if clip.mode == "resample" {
        return 1.0;
    }
    clip_dur_ratio(clip, tempo) * clip_pitch_ratio(clip)
}

/// The key a stretched copy of a clip's audio is cached under.
fn stretched_key(media_id: &str, ratio: f32) -> String {
    format!("{media_id}#stretch{ratio:.4}")
}

/// One note of a MIDI clip, already placed on the timeline in beats.
struct PlayNote {
    start_beat: f64,
    end_beat: f64,
    note: u8,
    vel: f32,
}

#[derive(Clone)]
struct SynthSettings {
    wave: u8,
    attack: f32,
    decay: f32,
    sustain: f32,
    release: f32,
    gain: f32,
    /// Second oscillator detune, as a frequency ratio.
    detune: f32,
    sub: f32,
    noise: f32,
    /// Low-pass cutoff in Hz; 0 means the filter is out of the path.
    cutoff: f32,
    cutoff_env: f32,
}

/// A sample instrument: the audio to play, and the note it sounds at speed.
struct SamplePlan {
    media_id: String,
    root: u8,
}

/// Everything one track needs for a block.
struct TrackPlan {
    id: String,
    gain: f32,
    pan: f32,
    /// The whole effect chain for this channel.
    fx: fx::FxSet,
    /// Automation points for gain and pan, sorted by beat.
    gain_lane: Vec<(f64, f32)>,
    pan_lane: Vec<(f64, f32)>,
    /// Automation points for the clip envelope's attack and release, in
    /// seconds, sorted by beat. They override the clip's own times.
    attack_lane: Vec<(f64, f32)>,
    release_lane: Vec<(f64, f32)>,
    synth: Option<SynthSettings>,
    sample: Option<SamplePlan>,
    clips: Vec<PlayClip>,
    notes: Vec<PlayNote>,
    /// Some when this channel is a bus: it sums what plays into it.
    bus: bool,
    /// The bus this channel plays into; None is the master.
    output: Option<String>,
    /// Extra feeds into other buses, on top of the main output.
    sends: Vec<(String, f32)>,
    /// An effect knob this channel's lane is driving: which effect, which knob,
    /// and the points, sorted by beat.
    fx_lane: Option<(String, String, Vec<(f64, f32)>)>,
    /// A frozen channel already has its instrument and effects baked into the
    /// render that plays in its place, so neither runs again here.
    frozen: bool,
}

struct Snapshot {
    time_sig: [u32; 2],
    /// The project's tempos, so the audio thread can turn frames into beats
    /// without touching the project.
    tempo: project::TempoMap,
    tracks: Vec<TrackPlan>,
    media: HashMap<String, Arc<Vec<f32>>>,
    master_fx: fx::FxSet,
}

impl Snapshot {
    fn empty() -> Self {
        Self {
            time_sig: [4, 4],
            tempo: project::TempoMap::default(),
            tracks: Vec::new(),
            media: HashMap::new(),
            master_fx: fx::FxSet::default(),
        }
    }
}

#[derive(Clone, Copy, PartialEq)]
enum Stage {
    Idle,
    Attack,
    Decay,
    Sustain,
    Release,
}

struct Voice {
    note: u8,
    freq: f32,
    phase: f32,
    /// The second oscillator's own phase, so a detuned pair beats.
    phase2: f32,
    /// read position, in samples, when the track plays a sample
    pos: f64,
    env: f32,
    vel: f32,
    stage: Stage,
    gate: bool,
    /// This voice's noise generator state.
    seed: u32,
    /// This voice's low-pass memory.
    lp: f32,
}

impl Voice {
    fn idle() -> Self {
        Self {
            note: 0,
            freq: 0.0,
            phase: 0.0,
            phase2: 0.0,
            pos: 0.0,
            env: 0.0,
            vel: 1.0,
            stage: Stage::Idle,
            gate: false,
            seed: 0x9e37_79b9,
            lp: 0.0,
        }
    }

    /// A cheap deterministic noise sample, 1..-1, different per voice.
    fn noise(&mut self) -> f32 {
        self.seed = self.seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
        (self.seed >> 9) as f32 / 4_194_304.0 - 1.0
    }
}

/// One cycle of a wave shape, from a phase of 0..1.
fn shape(phase: f32, wave: u8) -> f32 {
    match wave {
        1 => 2.0 * phase - 1.0,
        2 => {
            if phase < 0.5 {
                1.0
            } else {
                -1.0
            }
        }
        _ => (phase * TAU).sin(),
    }
}

#[derive(Default)]
struct Biquad {
    b0: f32,
    b1: f32,
    b2: f32,
    a1: f32,
    a2: f32,
    x1: f32,
    x2: f32,
    y1: f32,
    y2: f32,
}

impl Biquad {
    /// RBJ low pass.
    fn set_lowpass(&mut self, cutoff_hz: f32, resonance: f32, sample_rate: f32) {
        let cutoff = cutoff_hz.clamp(20.0, sample_rate * 0.45);
        let q = resonance.clamp(0.2, 8.0);
        let w0 = TAU * cutoff / sample_rate;
        let (sin_w0, cos_w0) = w0.sin_cos();
        let alpha = sin_w0 / (2.0 * q);
        let a0 = 1.0 + alpha;
        self.b0 = ((1.0 - cos_w0) / 2.0) / a0;
        self.b1 = (1.0 - cos_w0) / a0;
        self.b2 = self.b0;
        self.a1 = (-2.0 * cos_w0) / a0;
        self.a2 = (1.0 - alpha) / a0;
    }

    fn process(&mut self, x: f32) -> f32 {
        let y = self.b0 * x + self.b1 * self.x1 + self.b2 * self.x2
            - self.a1 * self.y1
            - self.a2 * self.y2;
        self.x2 = self.x1;
        self.x1 = x;
        self.y2 = self.y1;
        self.y1 = y;
        y
    }
}

struct TrackDsp {
    fx: fx::FxChain,
    voices: Vec<Voice>,
    /// Which pitches a scheduled MIDI note is currently holding down, so the
    /// sequencer sends each note on and note off exactly once.
    gate: [bool; 128],
}

impl TrackDsp {
    fn new(sample_rate: u32) -> Self {
        Self {
            fx: fx::FxChain::new(sample_rate as f32),
            voices: (0..MAX_VOICES).map(|_| Voice::idle()).collect(),
            gate: [false; 128],
        }
    }

    fn note_on(&mut self, note: u8, freq: f32, vel: f32) {
        let slot = self
            .voices
            .iter()
            .position(|v| v.stage == Stage::Idle)
            .unwrap_or_else(|| {
                // steal the quietest voice
                let mut best = 0;
                let mut lowest = f32::MAX;
                for (index, voice) in self.voices.iter().enumerate() {
                    if voice.env < lowest {
                        lowest = voice.env;
                        best = index;
                    }
                }
                best
            });
        let voice = &mut self.voices[slot];
        voice.note = note;
        voice.freq = freq;
        voice.phase = 0.0;
        voice.phase2 = 0.0;
        voice.pos = 0.0;
        voice.env = 0.0;
        voice.vel = vel.clamp(0.0, 1.0);
        voice.stage = Stage::Attack;
        voice.gate = true;
        voice.lp = 0.0;
        voice.seed = 0x9e37_79b9u32
            .wrapping_add((note as u32).wrapping_mul(2_654_435_761))
            .wrapping_add((vel * 1_000.0) as u32);
    }

    fn note_off(&mut self, note: u8) {
        for voice in self.voices.iter_mut() {
            if voice.note == note && voice.gate {
                voice.gate = false;
                voice.stage = Stage::Release;
            }
        }
    }

    /// Release every voice, used when the transport stops under a MIDI note.
    fn note_off_all(&mut self) {
        for voice in self.voices.iter_mut() {
            if voice.stage != Stage::Idle {
                voice.gate = false;
                voice.stage = Stage::Release;
            }
        }
    }
}

struct Clock {
    bpm: f64,
    anchor_frames: u64,
    anchor_beats: f64,
}

#[derive(Clone)]
struct NoteEvent {
    track_id: String,
    note: u8,
    on: bool,
    vel: f32,
}

struct Shared {
    playing: AtomicBool,
    test_tone: AtomicBool,
    software_paced: AtomicBool,
    stream_frames: AtomicU64,
    play_frames: AtomicU64,
    period_frames: AtomicU32,
    peak_bits: AtomicU32,
    master_gain_bits: AtomicU32,
    sample_rate: u32,
    #[allow(dead_code)]
    channels: u16,
    stream_start: Mutex<Option<Instant>>,
    clock: Mutex<Clock>,
    snapshot: Mutex<Arc<Snapshot>>,
    media: Mutex<HashMap<String, Arc<Vec<f32>>>>,
    dsp: Mutex<HashMap<String, TrackDsp>>,
    /// Loaded VST3 plugins, keyed by channel id (a track id, or "master").
    vst: Mutex<HashMap<String, Arc<Mutex<vst::VstInstance>>>>,
    meters: Mutex<HashMap<String, f32>>,
    master_peak: Mutex<f32>,
    notes: Mutex<Vec<NoteEvent>>,
    project_path: Mutex<PathBuf>,
    metronome: AtomicBool,
    /// Count-in before capture: frames left, frames total, and whether it runs.
    count_in_left: AtomicU64,
    count_in_len: AtomicU64,
    count_in_active: AtomicBool,
    /// The loop region: when it is on, the playhead runs from `loop_start` and
    /// wraps back there every time it reaches `loop_end`.
    loop_on: AtomicBool,
    loop_start_bits: AtomicU64,
    loop_end_bits: AtomicU64,
    recording: AtomicBool,
    rec_frames: AtomicU64,
    rec: Mutex<Vec<f32>>,
    rec_track: Mutex<Option<String>>,
    /// Where the transport was when capture began, in beats. Kept here because
    /// the clock's anchor moves on a loop wrap or a seek, which would put the
    /// take at the wrong place on the timeline.
    rec_start_beat: Mutex<f64>,
    input_name: Mutex<Option<String>>,
    input_channels: AtomicU32,
    input_rate: AtomicU32,
    /// Channel to the thread that owns the capture stream: sending a device
    /// name (or None for the system default) makes it reopen.
    input_tx: Mutex<Option<std::sync::mpsc::Sender<Option<String>>>>,
}

impl Shared {
    fn new(sample_rate: u32, channels: u16) -> Self {
        Self {
            playing: AtomicBool::new(false),
            test_tone: AtomicBool::new(false),
            software_paced: AtomicBool::new(false),
            stream_frames: AtomicU64::new(0),
            play_frames: AtomicU64::new(0),
            period_frames: AtomicU32::new(0),
            peak_bits: AtomicU32::new(0),
            master_gain_bits: AtomicU32::new(1.0f32.to_bits()),
            sample_rate,
            channels,
            stream_start: Mutex::new(None),
            clock: Mutex::new(Clock {
                bpm: 120.0,
                anchor_frames: 0,
                anchor_beats: 0.0,
            }),
            snapshot: Mutex::new(Arc::new(Snapshot::empty())),
            media: Mutex::new(HashMap::new()),
            dsp: Mutex::new(HashMap::new()),
            vst: Mutex::new(HashMap::new()),
            meters: Mutex::new(HashMap::new()),
            master_peak: Mutex::new(0.0),
            notes: Mutex::new(Vec::new()),
            project_path: Mutex::new(default_project_path()),
            metronome: AtomicBool::new(false),
            count_in_left: AtomicU64::new(0),
            count_in_len: AtomicU64::new(0),
            count_in_active: AtomicBool::new(false),
            loop_on: AtomicBool::new(false),
            loop_start_bits: AtomicU64::new(0.0f64.to_bits()),
            loop_end_bits: AtomicU64::new(0.0f64.to_bits()),
            recording: AtomicBool::new(false),
            rec_frames: AtomicU64::new(0),
            rec: Mutex::new(Vec::new()),
            rec_track: Mutex::new(None),
            rec_start_beat: Mutex::new(0.0),
            input_name: Mutex::new(None),
            input_channels: AtomicU32::new(0),
            input_rate: AtomicU32::new(0),
            input_tx: Mutex::new(None),
        }
    }
}

pub struct Engine {
    shared: Arc<Shared>,
    _stream: Option<cpal::Stream>,
    status: EngineStatus,
}

impl Engine {
    /// Open the output device.
    ///
    /// The system default device is probed in a child process first (opening the
    /// ALSA "default" PCM can leave the plugin in a failed state, so the probe
    /// must not share a process with the engine). If it really works the system
    /// configuration is left alone; otherwise ALSA is pointed at the bundled
    /// config whose default PCM is the null sink. Either way the app comes up.
    pub fn new() -> Result<Self, String> {
        bootstrap_session_env();

        if let Ok(path) = std::env::var("SPICYLAB_ALSA_CONF") {
            std::env::set_var("ALSA_CONFIG_PATH", path);
            return Self::open(None);
        }

        if system_default_works() {
            match Self::open(None) {
                Ok(engine) => return Ok(engine),
                Err(error) => {
                    eprintln!("spicylab: system device failed after a good probe: {error}");
                    return Self::open_with_null_sink(error);
                }
            }
        }

        eprintln!("spicylab: the system default audio device did not open; using the null sink");
        Self::open_with_null_sink("the system default audio device did not open".to_string())
    }

    fn open_with_null_sink(reason: String) -> Result<Self, String> {
        match headless_conf_path() {
            Some(conf) => std::env::set_var("ALSA_CONFIG_PATH", conf),
            None => eprintln!("spicylab: could not write the headless ALSA config"),
        }
        // A user ~/.asoundrc can redefine "default", so ask for the named sink.
        let opened = Self::open(Some("spicylab_headless".to_string()))
            .or_else(|_| Self::open(Some("spicylab_null".to_string())))
            .or_else(|_| Self::open(None));
        match opened {
            Ok(engine) => Ok(engine),
            Err(error) => {
                eprintln!("spicylab: null sink did not open: {error}");
                Ok(Self::without_device(format!("{reason}; null sink: {error}")))
            }
        }
    }

    /// A running engine with no audio device: transport, project and UI work,
    /// nothing is rendered. Used when every device refuses to open.
    fn without_device(error: String) -> Self {
        let shared = Arc::new(Shared::new(44_100, 2));
        let status = EngineStatus {
            device: "no audio device".to_string(),
            host: cpal::default_host().id().name().to_string(),
            sample_rate: 44_100,
            channels: 2,
            period_frames: 0,
            headless: false,
            paced_by: "none".to_string(),
            alsa_conf: std::env::var("ALSA_CONFIG_PATH").ok(),
            error: Some(error),
        };
        Self {
            shared,
            _stream: None,
            status,
        }
    }

    fn open(preferred: Option<String>) -> Result<Self, String> {
        let host = cpal::default_host();
        let device = match &preferred {
            Some(name) => pick_device(&host, name)?,
            None => host
                .default_output_device()
                .ok_or_else(|| "no default output device".to_string())?,
        };
        let device_name = device.name().unwrap_or_else(|_| "<unnamed>".into());
        let headless = device_name == "spicylab_null";

        let supported = device
            .default_output_config()
            .map_err(|e| format!("device '{device_name}' has no output config: {e}"))?;
        let format = supported.sample_format();
        let mut config = supported.config();
        config.buffer_size = BufferSize::Fixed(requested_period());

        let shared = Arc::new(Shared {
            playing: AtomicBool::new(false),
            test_tone: AtomicBool::new(false),
            software_paced: AtomicBool::new(false),
            stream_frames: AtomicU64::new(0),
            play_frames: AtomicU64::new(0),
            period_frames: AtomicU32::new(0),
            peak_bits: AtomicU32::new(0),
            master_gain_bits: AtomicU32::new(1.0f32.to_bits()),
            sample_rate: config.sample_rate.0,
            channels: config.channels,
            stream_start: Mutex::new(None),
            clock: Mutex::new(Clock {
                bpm: 120.0,
                anchor_frames: 0,
                anchor_beats: 0.0,
            }),
            snapshot: Mutex::new(Arc::new(Snapshot::empty())),
            media: Mutex::new(HashMap::new()),
            dsp: Mutex::new(HashMap::new()),
            vst: Mutex::new(HashMap::new()),
            meters: Mutex::new(HashMap::new()),
            master_peak: Mutex::new(0.0),
            notes: Mutex::new(Vec::new()),
            project_path: Mutex::new(default_project_path()),
            metronome: AtomicBool::new(false),
            count_in_left: AtomicU64::new(0),
            count_in_len: AtomicU64::new(0),
            count_in_active: AtomicBool::new(false),
            loop_on: AtomicBool::new(false),
            loop_start_bits: AtomicU64::new(0.0f64.to_bits()),
            loop_end_bits: AtomicU64::new(0.0f64.to_bits()),
            recording: AtomicBool::new(false),
            rec_frames: AtomicU64::new(0),
            rec: Mutex::new(Vec::new()),
            rec_track: Mutex::new(None),
            rec_start_beat: Mutex::new(0.0),
            input_name: Mutex::new(None),
            input_channels: AtomicU32::new(0),
            input_rate: AtomicU32::new(0),
            input_tx: Mutex::new(None),
        });

        let stream = match make_stream(&device, format, &config, &shared) {
            Ok(s) => s,
            Err(_) => {
                config.buffer_size = BufferSize::Default;
                make_stream(&device, format, &config, &shared)?
            }
        };

        *shared.stream_start.lock().unwrap() = Some(Instant::now());
        stream
            .play()
            .map_err(|e| format!("could not start the audio stream: {e}"))?;

        // Does the device pace the callback? Watch it for 150 ms.
        let before = shared.stream_frames.load(Ordering::Relaxed);
        std::thread::sleep(Duration::from_millis(150));
        let produced = shared.stream_frames.load(Ordering::Relaxed) - before;
        let realtime = (config.sample_rate.0 as f64 * 0.15) as u64;
        let paced = (produced as f64) <= realtime as f64 * 3.0;
        shared.software_paced.store(!paced, Ordering::Relaxed);
        *shared.stream_start.lock().unwrap() = Some(Instant::now());
        shared.stream_frames.store(0, Ordering::Relaxed);

        // Capture device for recording. A machine without one is not an error:
        // the app runs and the record control says why it cannot arm.
        //
        // The stream itself lives on its own thread: the platform's stream type
        // cannot cross threads, so the handle only sends a device name and that
        // thread reopens the device.
        let (input_tx, input_rx) = std::sync::mpsc::channel::<Option<String>>();
        *shared.input_tx.lock().unwrap() = Some(input_tx);
        {
            let shared = shared.clone();
            std::thread::Builder::new()
                .name("spicylab-input".to_string())
                .spawn(move || input_thread(shared, input_rx))
                .map_err(|e| format!("could not start the capture thread: {e}"))?;
        }

        let measured_period = shared.period_frames.load(Ordering::Relaxed);
        let status = EngineStatus {
            device: device_name,
            host: host.id().name().to_string(),
            sample_rate: config.sample_rate.0,
            channels: config.channels,
            period_frames: if measured_period > 0 {
                measured_period
            } else {
                REQUESTED_PERIOD
            },
            headless,
            paced_by: if paced {
                "device".to_string()
            } else {
                "software clock".to_string()
            },
            alsa_conf: std::env::var("ALSA_CONFIG_PATH").ok(),
            error: None,
        };

        Ok(Self {
            shared,
            _stream: Some(stream),
            status,
        })
    }

    pub fn handle(&self) -> EngineHandle {
        EngineHandle {
            shared: self.shared.clone(),
            status: self.status.clone(),
        }
    }
}

/// Open the device and keep it running on a dedicated thread for the life of
/// the process, returning the handle the app talks to.
/// Start the engine on a chosen output device and buffer size. A device that
/// is no longer there falls back to the system default and says so, rather
/// than leaving the app silent with no explanation.
pub fn start_with(device: Option<String>, period: u32) -> Result<EngineHandle, String> {
    if period > 0 {
        REQUESTED_PERIOD_OVERRIDE.store(period, Ordering::Relaxed);
    }
    let wanted = device.clone();
    match spawn_engine(wanted.clone()) {
        Ok(handle) => Ok(handle),
        Err(error) => match wanted {
            Some(name) => {
                let note = format!("\"{name}\" would not open ({error}); using the system default");
                eprintln!("spicylab: {note}");
                *AUDIO_NOTICE.lock().unwrap() = Some(note);
                spawn_engine(None)
            }
            None => Err(error),
        },
    }
}

/// The last thing worth telling the user about the audio device, if anything.
pub fn audio_notice() -> Option<String> {
    AUDIO_NOTICE.lock().unwrap().clone()
}

fn spawn_engine(device: Option<String>) -> Result<EngineHandle, String> {
    let (tx, rx) = std::sync::mpsc::channel::<Result<EngineHandle, String>>();
    std::thread::Builder::new()
        .name("spicylab-audio".to_string())
        .spawn(move || match Engine::open(device) {
            Ok(engine) => {
                let handle = engine.handle();
                let _ = tx.send(Ok(handle));
                let _keep_alive = engine;
                loop {
                    std::thread::park();
                }
            }
            Err(error) => {
                let _ = tx.send(Err(error));
            }
        })
        .map_err(|error| format!("could not start the audio thread: {error}"))?;
    rx.recv()
        .map_err(|error| format!("the audio thread did not answer: {error}"))?
}

pub fn start() -> Result<EngineHandle, String> {
    let (tx, rx) = std::sync::mpsc::channel::<Result<EngineHandle, String>>();

    std::thread::Builder::new()
        .name("spicylab-audio".to_string())
        .spawn(move || match Engine::new() {
            Ok(engine) => {
                let handle = engine.handle();
                let _ = tx.send(Ok(handle));
                let _keep_alive = engine;
                loop {
                    std::thread::park();
                }
            }
            Err(error) => {
                let _ = tx.send(Err(error));
            }
        })
        .map_err(|e| format!("could not start the audio thread: {e}"))?;

    // Opening a device can take a few seconds on a cold or slow machine.
    match rx.recv_timeout(Duration::from_secs(30)) {
        Ok(result) => result,
        Err(e) => Err(format!("audio thread did not report back: {e}")),
    }
}

#[derive(Clone)]
pub struct EngineHandle {
    shared: Arc<Shared>,
    status: EngineStatus,
}

impl EngineHandle {
    pub fn status(&self) -> EngineStatus {
        self.status.clone()
    }

    pub fn play(&self) {
        self.shared.playing.store(true, Ordering::Relaxed);
    }

    /// Stop the clock but keep the playhead where it is.
    pub fn pause(&self) {
        self.shared.playing.store(false, Ordering::Relaxed);
        if let Ok(mut notes) = self.shared.notes.lock() {
            notes.push(NoteEvent {
                track_id: String::new(),
                note: 255,
                on: false,
                vel: 0.0,
            });
        }
    }

    pub fn stop(&self) {
        if self.shared.count_in_active.load(Ordering::Relaxed) {
            self.cancel_count_in();
            return;
        }
        self.shared.playing.store(false, Ordering::Relaxed);
        if let Ok(mut notes) = self.shared.notes.lock() {
            notes.push(NoteEvent {
                track_id: String::new(),
                note: 255,
                on: false,
                vel: 0.0,
            });
        }
    }

    /// Set the loop region and whether it runs. An empty or backwards region
    /// turns looping off, so a stray drag can never trap the playhead.
    pub fn set_loop(&self, on: bool, start_beat: f64, end_beat: f64) {
        let start = start_beat.max(0.0);
        let end = end_beat.max(0.0);
        let usable = end > start + 0.01;
        self.shared
            .loop_start_bits
            .store(start.to_bits(), Ordering::Relaxed);
        self.shared.loop_end_bits.store(end.to_bits(), Ordering::Relaxed);
        self.shared
            .loop_on
            .store(on && usable, Ordering::Relaxed);
    }

    pub fn loop_region(&self) -> (bool, f64, f64) {
        (
            self.shared.loop_on.load(Ordering::Relaxed),
            f64::from_bits(self.shared.loop_start_bits.load(Ordering::Relaxed)),
            f64::from_bits(self.shared.loop_end_bits.load(Ordering::Relaxed)),
        )
    }

    pub fn set_playhead(&self, beats: f64) {
        let beats = beats.max(0.0);
        let mut clock = self.shared.clock.lock().unwrap();
        clock.anchor_beats = beats;
        clock.anchor_frames = 0;
        drop(clock);
        self.shared.play_frames.store(0, Ordering::Relaxed);
    }

    pub fn set_tempo(&self, bpm: f64) -> f64 {
        let bpm = if bpm.is_finite() {
            bpm.clamp(20.0, 300.0)
        } else {
            120.0
        };
        let frames = self.shared.play_frames.load(Ordering::Relaxed);
        let sr = self.status.sample_rate as f64;
        let tempo_map = self.shared.snapshot.lock().unwrap().tempo.clone();
        let mut clock = self.shared.clock.lock().unwrap();
        let seconds = tempo_map.seconds_at(clock.anchor_beats)
            + frames.saturating_sub(clock.anchor_frames) as f64 / sr;
        clock.anchor_frames = frames;
        clock.anchor_beats = tempo_map.beat_at(seconds);
        clock.bpm = bpm;
        bpm
    }

    /// The click track: a short tone on every beat, accented on the downbeat.
    pub fn set_metronome(&self, on: bool) {
        self.shared.metronome.store(on, Ordering::Relaxed);
    }

    pub fn set_test_tone(&self, on: bool) {
        self.shared.test_tone.store(on, Ordering::Relaxed);
    }

    pub fn set_master_gain(&self, gain: f32) {
        let gain = if gain.is_finite() { gain.clamp(0.0, 2.0) } else { 1.0 };
        self.shared
            .master_gain_bits
            .store(gain.to_bits(), Ordering::Relaxed);
    }

    pub fn note_on(&self, track_id: &str, note: u8) {
        self.note_on_vel(track_id, note, 1.0);
    }

    /// A note with the velocity it was struck at, 0.0 to 1.0.
    pub fn note_on_vel(&self, track_id: &str, note: u8, vel: f32) {
        let vel = if vel.is_finite() { vel.clamp(0.05, 1.0) } else { 1.0 };
        if let Ok(mut notes) = self.shared.notes.lock() {
            notes.push(NoteEvent {
                track_id: track_id.to_string(),
                note,
                on: true,
                vel,
            });
        }
    }

    pub fn note_off(&self, track_id: &str, note: u8) {
        if let Ok(mut notes) = self.shared.notes.lock() {
            notes.push(NoteEvent {
                track_id: track_id.to_string(),
                note,
                on: false,
                vel: 0.0,
            });
        }
    }

    /// The capture device, when the machine has one.
    pub fn input_info(&self) -> Option<InputInfo> {
        let device = self.shared.input_name.lock().unwrap().clone()?;
        Some(InputInfo {
            device,
            channels: self.shared.input_channels.load(Ordering::Relaxed),
            sample_rate: self.shared.input_rate.load(Ordering::Relaxed),
        })
    }

    /// Switch the capture device. None means the system default.
    pub fn set_input_device(&self, name: Option<String>) -> Result<(), String> {
        let sender = self
            .shared
            .input_tx
            .lock()
            .unwrap()
            .clone()
            .ok_or_else(|| "the capture thread is not running".to_string())?;
        sender
            .send(name)
            .map_err(|_| "the capture thread has stopped".to_string())
    }

    /// Arm and start recording onto a track. With `count_in_bars` above zero
    /// the click runs for that many bars first, the transport stays parked at
    /// the playhead, and capture plus the clock start on the bar after it, so
    /// the take still begins where the playhead was.
    pub fn record_start(&self, track_id: &str, count_in_bars: u32) -> Result<(), String> {
        if self.input_info().is_none() {
            return Err(
                "no capture device: recording needs a microphone or line input".to_string(),
            );
        }
        if self.shared.recording.load(Ordering::Relaxed)
            || self.shared.count_in_active.load(Ordering::Relaxed)
        {
            return Err("already recording".to_string());
        }
        self.shared.rec.lock().unwrap().clear();
        self.shared.rec_frames.store(0, Ordering::Relaxed);
        *self.shared.rec_track.lock().unwrap() = Some(track_id.to_string());
        let bars = count_in_bars.min(8) as f64;
        if bars > 0.0 {
            let bpm = self.shared.clock.lock().unwrap().bpm;
            let sr = self.status.sample_rate as f64;
            let bpb = beats_per_bar(self.shared.snapshot.lock().unwrap().time_sig);
            let frames = (bars * bpb * 60.0 / bpm * sr).round().max(1.0) as u64;
            self.shared.playing.store(false, Ordering::Relaxed);
            self.shared.recording.store(false, Ordering::Relaxed);
            self.shared.count_in_len.store(frames, Ordering::Relaxed);
            self.shared.count_in_left.store(frames, Ordering::Relaxed);
            self.shared.count_in_active.store(true, Ordering::Relaxed);
            return Ok(());
        }
        self.shared.recording.store(true, Ordering::Relaxed);
        self.play();
        *self.shared.rec_start_beat.lock().unwrap() =
            self.shared.clock.lock().unwrap().anchor_beats;
        Ok(())
    }

    /// Drop a count-in that has not finished and disarm the track again.
    pub fn cancel_count_in(&self) {
        self.shared.count_in_active.store(false, Ordering::Relaxed);
        self.shared.count_in_left.store(0, Ordering::Relaxed);
        self.shared.count_in_len.store(0, Ordering::Relaxed);
        self.shared.recording.store(false, Ordering::Relaxed);
        self.shared.playing.store(false, Ordering::Relaxed);
        *self.shared.rec_track.lock().unwrap() = None;
        self.shared.rec.lock().unwrap().clear();
        self.shared.rec_frames.store(0, Ordering::Relaxed);
    }

    /// Stop capturing and hand back the take as a WAV in the temp directory.
    /// Importing it into the project is the caller's job, so the take goes
    /// through the same decode, hash and peak path as any other sample.
    pub fn record_stop(&self) -> Result<RecordedTake, String> {
        if !self.shared.recording.load(Ordering::Relaxed) {
            return Err("not recording".to_string());
        }
        self.shared.recording.store(false, Ordering::Relaxed);
        let rate = self.shared.input_rate.load(Ordering::Relaxed).max(1);
        let samples = {
            let mut buf = self.shared.rec.lock().unwrap();
            std::mem::take(&mut *buf)
        };
        self.shared.rec_frames.store(0, Ordering::Relaxed);
        let track_id = self
            .shared
            .rec_track
            .lock()
            .unwrap()
            .clone()
            .unwrap_or_default();
        let start_beat = *self.shared.rec_start_beat.lock().unwrap();
        if samples.len() < (rate as usize / 10).max(1) {
            return Err("nothing was captured: check the input device and its level".to_string());
        }
        let name = format!("take-{}.wav", now_ms());
        let path = std::env::temp_dir().join(&name);
        project::write_wav_f32(&path, rate, &samples)?;
        Ok(RecordedTake {
            path: path.to_string_lossy().to_string(),
            name,
            track_id,
            start_beat,
            duration_sec: samples.len() as f64 / rate as f64,
            sample_rate: rate,
            peak: samples.iter().fold(0.0f32, |acc, s| acc.max(s.abs())),
        })
    }

    /// Render the project offline, faster than realtime, through the same
    /// mixer the audio callback uses.
    pub fn render(&self, project: &Project, end_beat: f64) -> Result<Rendered, String> {
        self.render_with(project, end_beat, true)
    }

    /// Render one track on its own: its clips, its level, pan and effects, with
    /// every other track silent and the master chain left out, so the stem
    /// drops into another session the way it was mixed here.
    pub fn render_stem(
        &self,
        project: &Project,
        track_id: &str,
        end_beat: f64,
    ) -> Result<Rendered, String> {
        let mut alone = project.clone();
        // Everything but the stem goes quiet - except the buses the stem plays
        // through, which would silence it on the way out.
        let mut open: Vec<String> = Vec::new();
        let mut next = project
            .tracks
            .iter()
            .find(|track| track.id == track_id)
            .and_then(|track| track.output.clone());
        while let Some(id) = next {
            if open.contains(&id) || open.len() > 32 {
                break;
            }
            next = project
                .tracks
                .iter()
                .find(|track| track.id == id)
                .and_then(|track| track.output.clone());
            open.push(id);
        }
        for track in alone.tracks.iter_mut() {
            if track.id == track_id || open.contains(&track.id) {
                track.muted = false;
                track.solo = false;
            } else {
                track.muted = true;
            }
        }
        alone.master_fx.clear();
        alone.master_vst = None;
        let rendered = self.render_with(&alone, end_beat, false);
        // The isolated project was only for this render: put the real one back,
        // whatever the render did, so the engine does not stay on one channel
        // with the master effects stripped.
        let _ = self.stage(project);
        rendered
    }

    fn render_with(
        &self,
        project: &Project,
        end_beat: f64,
        master: bool,
    ) -> Result<Rendered, String> {
        if master {
            self.set_project(project.clone())?;
        } else {
            self.stage(project)?;
        }
        let snapshot = self.shared.snapshot.lock().unwrap().clone();
        if std::env::var("SPICYLAB_DEBUG").is_ok() {
            for plan in snapshot.tracks.iter() {
                eprintln!(
                    "debug: track {} notes {} clips {} fx_lane {} first {:?} last {:?}",
                    plan.id,
                    plan.notes.len(),
                    plan.clips.len(),
                    plan.fx_lane.is_some(),
                    plan.notes.first().map(|n| (n.start_beat, n.end_beat, n.note)),
                    plan.notes.last().map(|n| (n.start_beat, n.end_beat, n.note)),
                );
            }
        }
        let sr = self.status.sample_rate;
        let sr_f = sr as f32;
        let bpm = project.tempo.max(1.0);
        let sec_per_beat = 60.0 / bpm;
        let master_gain = project.master_gain;
        let total_frames = (project.seconds_at(end_beat.max(0.0)) * sr as f64).ceil() as usize;
        let block = 512usize;
        let mut dsp_map: HashMap<String, TrackDsp> = HashMap::new();
        let mut meters: HashMap<String, f32> = HashMap::new();
        let mut mono: Vec<f32> = vec![0.0; block];
        let mut left: Vec<f32> = vec![0.0; block];
        let mut right: Vec<f32> = vec![0.0; block];
        let mut out: Vec<f32> = Vec::with_capacity(total_frames * 2);
        let mut master_chains = (fx::FxChain::new(sr_f), fx::FxChain::new(sr_f));
        let vst_map = self.shared.vst.lock().unwrap();
        let mut base = 0u64;
        while (base as usize) < total_frames {
            let frames = block.min(total_frames - base as usize);
            for value in left.iter_mut() {
                *value = 0.0;
            }
            for value in right.iter_mut() {
                *value = 0.0;
            }
            mix_tracks(
                &snapshot,
                &mut dsp_map,
                &mut meters,
                sr,
                frames,
                sr_f,
                base,
                0.0,
                sec_per_beat,
                master_gain,
                true,
                &vst_map,
                &mut mono,
                &mut left,
                &mut right,
            );
            if master {
                if let Some(slot) = vst_map.get("master") {
                    if let Ok(mut inst) = slot.try_lock() {
                        inst.process_stereo(&mut left[..frames], &mut right[..frames]);
                    }
                }
                fx::apply_master(&snapshot.master_fx, &mut master_chains, &mut left, &mut right);
            }
            for index in 0..frames {
                out.push(left[index].clamp(-1.0, 1.0));
                out.push(right[index].clamp(-1.0, 1.0));
            }
            base += frames as u64;
        }
        Ok(Rendered {
            samples: out,
            sample_rate: sr,
            seconds: total_frames as f64 / sr as f64,
        })
    }

    /// Keep the loaded plugin map in step with the project: load a plugin the
    /// project names but the mixer does not have, drop one it no longer has.
    fn sync_vst(&self, project: &Project) {
        let mut wanted: Vec<(String, Option<project::VstRef>)> = project
            .tracks
            .iter()
            .map(|track| (track.id.clone(), track.vst.clone()))
            .collect();
        wanted.push(("master".to_string(), project.master_vst.clone()));
        let sample_rate = self.status.sample_rate as f64;
        let block = vst::MAX_BLOCK;
        for (channel, want) in wanted {
            let current = {
                let map = self.shared.vst.lock().unwrap();
                map.get(&channel).cloned()
            };
            match want {
                Some(reference) => {
                    let matches = match &current {
                        Some(existing) => {
                            let inst = existing.lock().unwrap();
                            inst.info.path == reference.path && inst.info.uid == reference.uid
                        }
                        None => false,
                    };
                    if matches {
                        if let Some(existing) = current {
                            if let Ok(mut inst) = existing.lock() {
                                inst.set_enabled(reference.enabled);
                            }
                        }
                    } else {
                        match vst::VstInstance::load(&reference.path, sample_rate, block) {
                            Ok(mut inst) => {
                                inst.set_enabled(reference.enabled);
                                for (id, value) in &reference.params {
                                    if let Ok(id) = id.parse::<u32>() {
                                        inst.set_param(id, *value as f64);
                                    }
                                }
                                if !reference.state.is_empty() {
                                    inst.load_state(&reference.state);
                                }
                                let mut map = self.shared.vst.lock().unwrap();
                                map.insert(channel, Arc::new(Mutex::new(inst)));
                            }
                            Err(error) => {
                                eprintln!("spicylab: plugin for {channel}: {error}");
                            }
                        }
                    }
                }
                None => {
                    let mut map = self.shared.vst.lock().unwrap();
                    if map.remove(&channel).is_some() {
                        eprintln!("spicylab: project has no plugin on {channel}, dropped it");
                    }
                }
            }
        }
    }

    /// Copy each loaded plugin's state and parameter values into the project
    /// just before it is written, so the file reopens the way it sounded.
    fn fill_vst_state(&self, project: &mut Project) {
        let map = self.shared.vst.lock().unwrap();
        let mut fill = |channel: &str, reference: &mut project::VstRef| {
            if let Some(inst) = map.get(channel) {
                if let Ok(inst) = inst.lock() {
                    if let Some(state) = inst.save_state() {
                        reference.state = state;
                    }
                    for param in inst.params() {
                        reference
                            .params
                            .insert(param.id.to_string(), param.value as f32);
                    }
                    reference.enabled = inst.enabled;
                }
            }
        };
        for track in project.tracks.iter_mut() {
            if let Some(reference) = track.vst.as_mut() {
                let channel = track.id.clone();
                fill(&channel, reference);
            }
        }
        if let Some(reference) = project.master_vst.as_mut() {
            fill("master", reference);
        }
    }

    /// Every VST3 plugin on the machine's standard plugin folders.
    pub fn vst_scan(&self) -> Vec<vst::VstInfo> {
        vst::scan()
    }

    /// Put a plugin on a channel: a track id, or "master".
    pub fn vst_add(&self, channel: &str, path: &str) -> Result<Vec<vst::VstParam>, String> {
        let sample_rate = self.status.sample_rate as f64;
        let mut inst = vst::VstInstance::load(path, sample_rate, vst::MAX_BLOCK)?;
        inst.set_enabled(true);
        let params = inst.params();
        self.shared
            .vst
            .lock()
            .unwrap()
            .insert(channel.to_string(), Arc::new(Mutex::new(inst)));
        Ok(params)
    }

    pub fn vst_remove(&self, channel: &str) {
        let gone = self.shared.vst.lock().unwrap().remove(channel).is_some();
        eprintln!("spicylab: engine dropped plugin on {channel}: {gone}");
    }

    pub fn vst_info(&self, channel: &str) -> Option<vst::VstInfo> {
        let slot = self.shared.vst.lock().unwrap().get(channel).cloned()?;
        let mut info: Option<vst::VstInfo> = None;
        if let Ok(inst) = slot.lock() {
            info = Some(inst.info.clone());
        }
        info
    }

    pub fn vst_params(&self, channel: &str) -> Vec<vst::VstParam> {
        let slot = match self.shared.vst.lock().unwrap().get(channel).cloned() {
            Some(slot) => slot,
            None => return Vec::new(),
        };
        let mut list = Vec::new();
        if let Ok(inst) = slot.lock() {
            list = inst.params();
        }
        list
    }

    pub fn vst_set_param(&self, channel: &str, id: u32, value: f64) {
        let slot = self.shared.vst.lock().unwrap().get(channel).cloned();
        if let Some(slot) = slot {
            if let Ok(mut inst) = slot.lock() {
                inst.set_param(id, value);
            }
        }
    }

    pub fn vst_set_enabled(&self, channel: &str, on: bool) {
        let slot = self.shared.vst.lock().unwrap().get(channel).cloned();
        if let Some(slot) = slot {
            if let Ok(mut inst) = slot.lock() {
                inst.set_enabled(on);
            }
        }
    }

    pub fn mixer_state(&self) -> MixerState {
        let meters = self.shared.meters.lock().unwrap().clone();
        let master = *self.shared.master_peak.lock().unwrap();
        let tracks = meters
            .iter()
            .map(|(id, peak)| TrackLevel {
                id: id.clone(),
                peak_db: 20.0 * peak.max(1e-9).log10(),
            })
            .collect();
        MixerState {
            master_peak_db: 20.0 * master.max(1e-9).log10(),
            tracks,
        }
    }

    pub fn state(&self) -> TransportState {
        let frames = self.shared.play_frames.load(Ordering::Relaxed);
        let sr = self.status.sample_rate as f64;
        // The playhead is kept in beats; the map turns the frames since the
        // anchor into seconds and those back into beats, so a tempo change
        // moves the readout exactly as it moves the sound.
        let (tempo_map, time_sig) = {
            let snapshot = self.shared.snapshot.lock().unwrap();
            (snapshot.tempo.clone(), snapshot.time_sig)
        };
        let beats = {
            let clock = self.shared.clock.lock().unwrap();
            let seconds = tempo_map.seconds_at(clock.anchor_beats)
                + frames.saturating_sub(clock.anchor_frames) as f64 / sr;
            tempo_map.beat_at(seconds)
        };
        let bpm = tempo_map.tempo_at(beats);
        let peak = f32::from_bits(self.shared.peak_bits.load(Ordering::Relaxed));
        let bpb = beats_per_bar(time_sig);
        let bar = (beats / bpb).floor();
        let pulse = (beats - bar * bpb) * (time_sig[1].max(1) as f64 / 4.0);

        TransportState {
            playing: self.shared.playing.load(Ordering::Relaxed),
            seconds: tempo_map.seconds_at(beats),
            beats,
            bars: bar as u32 + 1,
            beat_in_bar: pulse.floor() as u32 + 1,
            ticks: (pulse.fract() * PPQ) as u32,
            frames,
            peak,
            peak_db: 20.0 * peak.max(1e-9).log10(),
            tempo: bpm,
            test_tone: self.shared.test_tone.load(Ordering::Relaxed),
            metronome: self.shared.metronome.load(Ordering::Relaxed),
            counting_in: {
                let left = self.shared.count_in_left.load(Ordering::Relaxed);
                if self.shared.count_in_active.load(Ordering::Relaxed) && left > 0 {
                    let per_beat = sr * 60.0 / bpm;
                    ((left as f64 / per_beat).ceil() as u32).max(1)
                } else {
                    0
                }
            },
        }
    }

    pub fn project_path(&self) -> PathBuf {
        self.shared.project_path.lock().unwrap().clone()
    }

    pub fn set_project(&self, project: Project) -> Result<Project, String> {
        // Saves arrive faster than the disk can take them while a control is
        // dragged. One at a time, in the order they were asked for.
        let _saving = lock_saves();
        let mut project = project;
        project.schema = project::SCHEMA;
        project.tempo = project.tempo.clamp(20.0, 300.0);
        self.load_media(&project)?;
        self.rebuild_snapshot(&project);
        self.sync_vst(&project);
        self.set_tempo(project.tempo);
        self.set_master_gain(project.master_gain);
        let path = self.project_path();
        let stored = self.save_to(&mut project, &path)?;
        Ok(stored)
    }

    /// Put a project into the engine without saving it: the mixer runs it, but
    /// the file on disk is left alone. Rendering a stem uses this, so exporting
    /// a track can never write a half-muted version of the song back to disk.
    fn stage(&self, project: &Project) -> Result<(), String> {
        let mut project = project.clone();
        project.schema = project::SCHEMA;
        project.tempo = project.tempo.clamp(20.0, 300.0);
        self.load_media(&project)?;
        self.rebuild_snapshot(&project);
        self.sync_vst(&project);
        self.set_tempo(project.tempo);
        self.set_master_gain(project.master_gain);
        Ok(())
    }

    /// Start a new project at `path`: the file is written there and becomes
    /// the project this session saves back to.
    pub fn new_project(&self, path: &str, mut project: Project) -> Result<Project, String> {
        let path = PathBuf::from(path);
        project.name = name_from_path(&path);
        *self.shared.project_path.lock().unwrap() = path.clone();
        self.set_project(project)
    }

    /// Write the project to `path`, storing media relative to it and hashing
    /// every sample. Returns the project as it was written.
    fn save_to(&self, project: &mut Project, path: &Path) -> Result<Project, String> {
        if let Some(dir) = path.parent() {
            std::fs::create_dir_all(dir)
                .map_err(|e| format!("cannot create {}: {e}", dir.display()))?;
        }
        let base = path.parent().unwrap_or(Path::new(".")).to_path_buf();
        for asset in project.media.iter_mut() {
            let absolute = PathBuf::from(&asset.path);
            if let Ok(relative) = absolute.strip_prefix(&base) {
                asset.relative_path = relative.display().to_string();
            } else if asset.relative_path.is_empty() {
                asset.relative_path = absolute.display().to_string();
            }
            if absolute.exists() {
                if let Ok(hash) = project::file_sha256(&absolute) {
                    asset.sha256 = hash;
                }
                if let Ok(meta) = std::fs::metadata(&absolute) {
                    asset.byte_size = meta.len();
                }
            }
        }
        self.fill_vst_state(project);
        let json = serde_json::to_string_pretty(project).map_err(|e| e.to_string())?;
        write_project_atomic(path, &json)?;
        Ok(project.clone())
    }

    /// Whether a file can be read as a project, without loading it into the
    /// engine. Used to decide if a backup is worth offering back.
    pub fn project_parses(path: &str) -> bool {
        read_project(&PathBuf::from(path)).is_ok()
    }

    pub fn open_project(&self, path: &str) -> Result<Project, String> {
        let path = PathBuf::from(path);
        let mut project = read_project(&path)?;
        project.name = name_from_path(&path);
        *self.shared.project_path.lock().unwrap() = path.clone();
        resolve_media(&mut project, &path);
        self.load_media(&project)?;
        self.rebuild_snapshot(&project);
        self.sync_vst(&project);
        self.set_tempo(project.tempo);
        self.set_master_gain(project.master_gain);
        Ok(project)
    }

    /// Write the project and its samples into one file, leaving the open
    /// project where it is.
    pub fn save_packed(&self, path: &str, project: Project) -> Result<Project, String> {
        let mut contents: Vec<(String, Vec<u8>)> = Vec::new();
        for asset in &project.media {
            let file = PathBuf::from(&asset.path);
            match std::fs::read(&file) {
                Ok(bytes) => contents.push((asset.id.clone(), bytes)),
                Err(error) => eprintln!(
                    "spicylab: cannot pack {}: {error}",
                    file.display()
                ),
            }
        }
        let mut project = project;
        self.fill_vst_state(&mut project);
        pack::write(Path::new(path), &project, &contents)?;
        Ok(project)
    }

    pub fn save_as(&self, path: &str, mut project: Project) -> Result<Project, String> {
        let _saving = lock_saves();
        let path = PathBuf::from(path);
        project.name = name_from_path(&path);
        *self.shared.project_path.lock().unwrap() = path.clone();
        self.save_to(&mut project, &path)
    }

    pub fn load_project(&self) -> Result<Project, String> {
        let path = self.project_path();
        if path.exists() {
            // If the project file will not read, the copy from before the last
            // save is the next best thing: open that instead of nothing.
            let mut project = match read_project(&path) {
                Ok(project) => project,
                Err(problem) => match read_project(&backup_path(&path)) {
                    Ok(project) => {
                        eprintln!("spicylab: {problem}; opened the previous good save instead");
                        project
                    }
                    Err(_) => return Err(problem),
                },
            };
            project.name = name_from_path(&path);
            resolve_media(&mut project, &path);
            self.load_media(&project)?;
            self.rebuild_snapshot(&project);
            self.sync_vst(&project);
            self.set_tempo(project.tempo);
            self.set_master_gain(project.master_gain);
            return Ok(project);
        }

        // First run on the new format: migrate the old ~/.spicylab project once.
        if let Some(migrated) = migrate_legacy(&path)? {
            self.load_media(&migrated)?;
            self.rebuild_snapshot(&migrated);
            self.sync_vst(&migrated);
            self.set_tempo(migrated.tempo);
            self.set_master_gain(migrated.master_gain);
            return Ok(migrated);
        }

        let project = Project::default();
        self.rebuild_snapshot(&project);
        self.sync_vst(&project);
        self.save_to(&mut project.clone(), &path)?;
        Ok(project)
    }

    /// Decode a file into the project's media folder and return its asset.
    /// The stored copy is hashed so a changed sample can be flagged later.
    pub fn import_audio(&self, path: &str) -> Result<project::MediaAsset, String> {
        let source = PathBuf::from(path);
        if !source.exists() {
            return Err(format!("{path} does not exist"));
        }
        let rate = self.status.sample_rate;
        let decoded = project::decode_file(&source, rate)?;
        let name = source
            .file_name()
            .map(|n| n.to_string_lossy().to_string())
            .unwrap_or_else(|| "audio".to_string());
        let id = format!("media-{}", now_ms());
        let project_path = self.project_path();
        let media_dir = media_dir_for(&project_path);
        std::fs::create_dir_all(&media_dir)
            .map_err(|e| format!("cannot create {}: {e}", media_dir.display()))?;
        let stored = media_dir.join(format!("{id}.wav"));
        project::write_wav_f32(&stored, rate, &decoded.samples)?;

        self.shared
            .media
            .lock()
            .unwrap()
            .insert(id.clone(), Arc::new(decoded.samples));

        let base = project_path.parent().unwrap_or(Path::new(".")).to_path_buf();
        let relative_path = stored
            .strip_prefix(&base)
            .map(|p| p.display().to_string())
            .unwrap_or_else(|_| stored.display().to_string());
        Ok(project::MediaAsset {
            id,
            name,
            path: stored.display().to_string(),
            relative_path,
            sha256: project::file_sha256(&stored).unwrap_or_default(),
            byte_size: std::fs::metadata(&stored).map(|m| m.len()).unwrap_or(0),
            missing: false,
            changed: false,
            source_rate: rate,
            duration_sec: decoded.duration_sec,
            peaks: decoded.peaks,
        })
    }

    fn load_media(&self, project: &Project) -> Result<(), String> {
        let mut media = self.shared.media.lock().unwrap();
        for asset in &project.media {
            if media.contains_key(&asset.id) {
                continue;
            }
            let path = PathBuf::from(&asset.path);
            if !path.exists() {
                continue;
            }
            match project::read_wav_f32(&path) {
                Ok((samples, _rate)) => {
                    media.insert(asset.id.clone(), Arc::new(samples));
                }
                Err(error) => eprintln!("spicylab: cannot load media {}: {error}", asset.path),
            }
        }
        Ok(())
    }

    fn rebuild_snapshot(&self, project: &Project) {
        let any_solo = project.tracks.iter().any(|t| t.solo);
        let tracks = project
            .tracks
            .iter()
            .map(|track| build_track_plan(track, project, any_solo))
            .collect();
        let mut media = self.shared.media.lock().unwrap().clone();
        // Pitch-keeping stretches are rendered here, once, rather than in the
        // audio callback: the callback only ever reads a finished buffer.
        for clip in &project.clips {
            if clip.mode == "resample" {
                continue;
            }
            let stretch = clip_stretch_for(clip, project.tempo) as f32;
            if (stretch - 1.0).abs() < 0.001 {
                continue;
            }
            let key = stretched_key(clip.playing_media(), stretch);
            if media.contains_key(&key) {
                continue;
            }
            if let Some(source) = media.get(clip.playing_media()) {
                let stretched = stretch::wsola(source, stretch, self.status.sample_rate as f32);
                media.insert(key, Arc::new(stretched));
            }
        }
        let master_fx = fx::build_fx(&project.master_fx);
        *self.shared.snapshot.lock().unwrap() = Arc::new(Snapshot {
            time_sig: project.time_sig,
            tempo: project.tempo_map(),
            tracks,
            media,
            master_fx,
        });

        // drop dsp state for tracks that no longer exist
        let mut dsp = self.shared.dsp.lock().unwrap();
        let ids: Vec<String> = project.tracks.iter().map(|t| t.id.clone()).collect();
        dsp.retain(|id, _| ids.contains(id));
    }
}

fn build_track_plan(track: &Track, project: &Project, any_solo: bool) -> TrackPlan {
    // A bus is never silenced by another channel's solo: the soloed channel
    // still has to reach the master through it.
    let audible = if track.bus {
        !track.muted
    } else if any_solo {
        track.solo
    } else {
        !track.muted
    };
    let tempo_map = project.tempo_map();
    let clips = if audible {
        project
            .clips
            .iter()
            .filter(|clip| clip.track_id == track.id)
            .map(|clip| {
                let dur = clip_dur_ratio(clip, project.tempo);
                let pitch = clip_pitch_ratio(clip);
                // A pitch-keeping clip is rendered ahead of time at the stretch
                // its length and pitch together ask for, then played at the
                // pitch rate; the resample mode reads the source faster or
                // slower and the pitch goes with it.
                // Where the clip's trim starts in the buffer it plays from.
                // A pitch-keeping stretch is played from a buffer that has
                // already been stretched, so the trim has to move with it.
                let mut offset_scale = 1.0f64;
                let (media_id, rate) = if clip.mode == "resample" {
                    (clip.playing_media().to_string(), 1.0 / dur)
                } else {
                    let stretch = clip_stretch_for(clip, project.tempo);
                    if (stretch - 1.0).abs() > 0.001 {
                        offset_scale = stretch;
                        (
                            stretched_key(clip.playing_media(), stretch as f32),
                            pitch,
                        )
                    } else {
                        (clip.playing_media().to_string(), pitch)
                    }
                };
                let length_beats = clip.duration_sec * dur * project.tempo / 60.0;
                let env = clip.env.clone().unwrap_or_default();
                PlayClip {
                    start_beat: clip.start_beat,
                    end_beat: clip.start_beat + length_beats,
                    offset_sec: clip.source_offset_sec * offset_scale,
                    start_sec: tempo_map.seconds_at(clip.start_beat),
                    media_id,
                    gain: clip.gain,
                    rate,
                    attack_sec: (env.attack_ms / 1000.0).max(0.0) as f64,
                    decay_sec: (env.decay_ms / 1000.0).max(0.0) as f64,
                    sustain: env.sustain.clamp(0.0, 1.0),
                    release_sec: (env.release_ms / 1000.0).max(0.0) as f64,
                    env_active: env.active(),
                }
            })
            .collect()
    } else {
        Vec::new()
    };

    let mut notes: Vec<PlayNote> = Vec::new();
    if audible {
        for clip in project.clips.iter().filter(|clip| clip.track_id == track.id) {
            if clip.kind != "midi" {
                continue;
            }
            let clip_len = if clip.length_beats > 0.0 {
                clip.length_beats
            } else {
                clip.duration_sec * project.tempo / 60.0
            };
            for note in &clip.notes {
                let start = clip.start_beat + note.start.max(0.0);
                let end = (start + note.length.max(0.01)).min(clip.start_beat + clip_len);
                if end <= start {
                    continue;
                }
                notes.push(PlayNote {
                    start_beat: start,
                    end_beat: end,
                    note: note.pitch.min(127),
                    vel: note.velocity.clamp(0.0, 1.0),
                });
            }
        }
        notes.sort_by(|a, b| {
            a.start_beat
                .partial_cmp(&b.start_beat)
                .unwrap_or(std::cmp::Ordering::Equal)
        });
    }

    let synth = if audible && track.kind == "instrument" {
        Some(SynthSettings {
            wave: match track.synth.wave.as_str() {
                "saw" => 1,
                "square" => 2,
                _ => 0,
            },
            attack: (track.synth.attack_ms / 1000.0).max(0.001),
            decay: (track.synth.decay_ms / 1000.0).max(0.001),
            sustain: track.synth.sustain.clamp(0.0, 1.0),
            release: (track.synth.release_ms / 1000.0).max(0.001),
            gain: track.synth.gain.clamp(0.0, 1.0),
            detune: 2f32.powf(track.synth.detune_cents.clamp(-100.0, 100.0) / 1200.0),
            sub: track.synth.sub.clamp(0.0, 1.0),
            noise: track.synth.noise.clamp(0.0, 1.0),
            cutoff: track.synth.cutoff_hz.clamp(0.0, 18_000.0),
            cutoff_env: track.synth.cutoff_env.clamp(0.0, 1.0),
        })
    } else {
        None
    };

    let sample = if audible && track.kind == "instrument" {
        track.sample.as_ref().map(|item| SamplePlan {
            media_id: item.media_id.clone(),
            root: item.root_note.min(127),
        })
    } else {
        None
    };

    // The chain: the mixer's own filter and delay inserts, plus everything the
    // rack has switched on. A muted track runs no effects at all.
    let mut fx = if audible {
        fx::build_fx(&track.fx)
    } else {
        fx::FxSet::default()
    };
    if audible && track.filter.enabled {
        fx.filter = Some([
            0.0,
            track.filter.cutoff_hz,
            track.filter.resonance,
            1.0,
            0.0,
            0.0,
        ]);
    }
    if audible && track.delay.enabled {
        fx.delay = Some([
            track.delay.time_ms,
            track.delay.feedback.clamp(0.0, 0.95),
            track.delay.mix.clamp(0.0, 1.0),
            6_000.0,
            0.0,
            0.0,
        ]);
    }

    let lane = |param: &str| -> Vec<(f64, f32)> {
        let mut points: Vec<(f64, f32)> = track
            .automation
            .iter()
            .filter(|lane| lane.param == param)
            .flat_map(|lane| lane.points.iter())
            .map(|point| (point.beat, point.value))
            .collect();
        points.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap_or(std::cmp::Ordering::Equal));
        points
    };

    TrackPlan {
        id: track.id.clone(),
        gain: if audible { track.gain.clamp(0.0, 2.0) } else { 0.0 },
        pan: track.pan.clamp(-1.0, 1.0),
        fx,
        synth,
        sample,
        clips,
        notes,
        gain_lane: lane("gain"),
        pan_lane: lane("pan"),
        attack_lane: lane("attack"),
        release_lane: lane("release"),
        bus: track.bus,
        output: track.output.clone(),
        sends: track
            .sends
            .iter()
            .map(|send| (send.to.clone(), send.level.clamp(0.0, 1.0)))
            .collect(),
        frozen: track.frozen,
        fx_lane: {
            // An effect knob is automated by naming it "fx:<effect>:<knob>".
            let param = track.auto_param.clone();
            let mut parts = param.splitn(3, ':');
            match (parts.next(), parts.next(), parts.next()) {
                (Some("fx"), Some(kind), Some(knob)) => track
                    .automation
                    .iter()
                    .find(|lane| lane.param == param)
                    .map(|lane| {
                        (
                            kind.to_string(),
                            knob.to_string(),
                            lane.points.iter().map(|point| (point.beat, point.value)).collect(),
                        )
                    })
                    .filter(|(_, _, points): &(String, String, Vec<(f64, f32)>)| !points.is_empty()),
                _ => None,
            }
        },
    }
}

/// The value of an automation lane at a beat, held flat before the first point
/// and after the last, straight between two points.
fn lane_value(points: &[(f64, f32)], beat: f64) -> Option<f32> {
    let first = points.first()?;
    if beat <= first.0 {
        return Some(first.1);
    }
    let last = points.last()?;
    if beat >= last.0 {
        return Some(last.1);
    }
    for pair in points.windows(2) {
        let (a, b) = (pair[0], pair[1]);
        if beat >= a.0 && beat <= b.0 {
            let span = (b.0 - a.0).max(1e-9);
            let t = ((beat - a.0) / span) as f32;
            return Some(a.1 + (b.1 - a.1) * t);
        }
    }
    Some(last.1)
}

/// The level a clip is played at, at a point on the timeline: the attack ramp
/// from silence, the decay down to the sustain level, the sustain itself, and
/// the release back to silence over the clip's last moments. Attack and release
/// are read from their automation lanes when those have points, so a curve can
/// change them as the clip plays.
fn clip_envelope(clip: &PlayClip, plan: &TrackPlan, beat: f64, sec_per_beat: f64) -> f32 {
    let attack = lane_value(&plan.attack_lane, beat)
        .map(|value| value.clamp(0.0, 4.0) as f64)
        .unwrap_or(clip.attack_sec);
    let release = lane_value(&plan.release_lane, beat)
        .map(|value| value.clamp(0.0, 4.0) as f64)
        .unwrap_or(clip.release_sec);
    let into = (beat - clip.start_beat) * sec_per_beat;
    let left = (clip.end_beat - beat) * sec_per_beat;
    let mut level = if attack > 0.0 && into < attack {
        (into / attack) as f32
    } else if clip.decay_sec > 0.0 && into < attack + clip.decay_sec {
        let down = ((into - attack) / clip.decay_sec) as f32;
        1.0 - (1.0 - clip.sustain) * down
    } else {
        clip.sustain
    };
    if release > 0.0 && left < release {
        level *= (left / release).max(0.0) as f32;
    }
    level.clamp(0.0, 1.0)
}

/// The project name is the file name, so the header and the window agree.
fn name_from_path(path: &Path) -> String {
    path.file_stem()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| "Untitled project".to_string())
}

/// ~/SpicyLab/Untitled.spicy
pub fn default_project_path() -> PathBuf {
    let home = std::env::var("HOME").unwrap_or_else(|_| ".".to_string());
    PathBuf::from(home).join("SpicyLab").join("Untitled.spicy")
}

/// Media for a project lives next to it: <dir>/<stem>.media/
pub fn media_dir_for(project_path: &Path) -> PathBuf {
    let stem = project_path
        .file_stem()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| "Untitled".to_string());
    let dir = project_path.parent().unwrap_or(Path::new(".")).to_path_buf();
    dir.join(format!("{stem}.media"))
}

/// The copy kept beside a project: the state it held before the latest save.
fn backup_path(path: &Path) -> PathBuf {
    let mut name = path.file_name().map(|n| n.to_os_string()).unwrap_or_default();
    name.push(".bak");
    path.with_file_name(name)
}

/// Save so a crash cannot cost him the project. The new text is written to a
/// temporary file beside the project and flushed to disk, the copy it is about
/// to replace is kept as `<name>.bak`, and only then does the new file take the
/// project's place in one step. Dying at any point leaves either the old file
/// or the new one, never half of each.
fn write_project_atomic(path: &Path, json: &str) -> Result<(), String> {
    use std::io::Write;
    let dir = path.parent().unwrap_or(Path::new("."));
    std::fs::create_dir_all(dir).map_err(|e| format!("cannot create {}: {e}", dir.display()))?;
    // A name of this save's own: a second save starting while the first is
    // still writing used to open the same temporary file and rename it out from
    // under the other one, which could leave half a project behind.
    let stem = path
        .file_stem()
        .and_then(|name| name.to_str())
        .unwrap_or("project");
    let tmp = dir.join(format!(
        ".{stem}.{}.{}.tmp",
        std::process::id(),
        SAVE_TMP.fetch_add(1, Ordering::Relaxed)
    ));
    let mut file = std::fs::File::create(&tmp)
        .map_err(|e| format!("cannot save {}: {e}", tmp.display()))?;
    file.write_all(json.as_bytes())
        .map_err(|e| format!("cannot save {}: {e}", tmp.display()))?;
    file.sync_all()
        .map_err(|e| format!("cannot save {}: {e}", tmp.display()))?;
    drop(file);
    if path.exists() {
        let _ = std::fs::copy(path, backup_path(path));
    }
    std::fs::rename(&tmp, path).map_err(|e| format!("cannot save {}: {e}", path.display()))?;
    Ok(())
}

fn read_project(path: &Path) -> Result<Project, String> {
    let bytes =
        std::fs::read(path).map_err(|e| format!("cannot read {}: {e}", path.display()))?;
    if pack::is_packed(&bytes) {
        let (mut project, contents) = pack::read(path)?;
        // A packed project keeps its samples inside the file; they are written
        // out to a cache folder so the rest of the engine reads them like any
        // other sample.
        let dir = packed_media_dir(path);
        std::fs::create_dir_all(&dir)
            .map_err(|e| format!("cannot unpack into {}: {e}", dir.display()))?;
        for (media_id, data) in contents {
            let file = dir.join(format!("{media_id}.wav"));
            std::fs::write(&file, &data)
                .map_err(|e| format!("cannot unpack {}: {e}", file.display()))?;
            if let Some(asset) = project.media.iter_mut().find(|item| item.id == media_id) {
                asset.path = file.display().to_string();
                asset.relative_path = String::new();
                asset.missing = false;
                asset.byte_size = data.len() as u64;
            }
        }
        return Ok(project);
    }
    let raw = String::from_utf8(bytes)
        .map_err(|_| format!("{} is not a SpicyLab project", path.display()))?;
    serde_json::from_str::<Project>(&raw)
        .map_err(|e| format!("{} is not a SpicyLab project: {e}", path.display()))
}

/// Where a packed project's samples are unpacked: one folder per file, named
/// after the path so two packed projects never share a sample folder.
fn packed_media_dir(project_path: &Path) -> PathBuf {
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    for byte in project_path.to_string_lossy().bytes() {
        hash ^= byte as u64;
        hash = hash.wrapping_mul(0x0000_0100_0000_01b3);
    }
    std::env::temp_dir().join(format!("spicylab-packed-{hash:016x}"))
}

/// Turn the stored relative paths into absolute ones and check every sample
/// against its hash. Missing or changed files are flagged, never dropped.
fn resolve_media(project: &mut Project, project_path: &Path) {
    let base = project_path.parent().unwrap_or(Path::new(".")).to_path_buf();
    for asset in project.media.iter_mut() {
        let absolute = if asset.relative_path.is_empty() {
            PathBuf::from(&asset.path)
        } else {
            base.join(&asset.relative_path)
        };
        asset.path = absolute.display().to_string();
        if !absolute.exists() {
            asset.missing = true;
            continue;
        }
        asset.missing = false;
        if !asset.sha256.is_empty() {
            match project::file_sha256(&absolute) {
                Ok(hash) => asset.changed = hash != asset.sha256,
                Err(_) => asset.changed = false,
            }
        }
    }
}

/// Move the old ~/.spicylab project (absolute media paths) into the new file.
fn migrate_legacy(target: &Path) -> Result<Option<Project>, String> {
    let legacy = project::project_dir().join("project.json");
    if !legacy.exists() {
        return Ok(None);
    }
    let mut project = read_project(&legacy)?;
    let media_dir = media_dir_for(target);
    std::fs::create_dir_all(&media_dir)
        .map_err(|e| format!("cannot create {}: {e}", media_dir.display()))?;
    let base = target.parent().unwrap_or(Path::new(".")).to_path_buf();

    for asset in project.media.iter_mut() {
        let source = PathBuf::from(&asset.path);
        if source.exists() {
            let file_name = source
                .file_name()
                .map(|n| n.to_string_lossy().to_string())
                .unwrap_or_else(|| format!("{}.wav", asset.id));
            let destination = media_dir.join(&file_name);
            if !destination.exists() {
                let _ = std::fs::copy(&source, &destination);
            }
            asset.path = destination.display().to_string();
            asset.relative_path = destination
                .strip_prefix(&base)
                .map(|p| p.display().to_string())
                .unwrap_or_default();
            asset.sha256 = project::file_sha256(&destination).unwrap_or_default();
            asset.byte_size = std::fs::metadata(&destination).map(|m| m.len()).unwrap_or(0);
        } else {
            asset.missing = true;
        }
    }
    project.schema = project::SCHEMA;
    project.name = name_from_path(target);

    if let Some(dir) = target.parent() {
        std::fs::create_dir_all(dir).ok();
    }
    let json = serde_json::to_string_pretty(&project).map_err(|e| e.to_string())?;
    std::fs::write(target, json).map_err(|e| format!("cannot write {}: {e}", target.display()))?;
    Ok(Some(project))
}

fn now_ms() -> u128 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0)
}

fn save_project(project: &Project) -> Result<(), String> {
    let dir = project::project_dir();
    std::fs::create_dir_all(&dir).map_err(|e| format!("cannot create {}: {e}", dir.display()))?;
    let path = dir.join("project.json");
    let json = serde_json::to_string_pretty(project).map_err(|e| e.to_string())?;
    std::fs::write(&path, json).map_err(|e| format!("cannot save the project: {e}"))
}

fn make_stream(
    device: &cpal::Device,
    format: SampleFormat,
    config: &StreamConfig,
    shared: &Arc<Shared>,
) -> Result<cpal::Stream, String> {
    let built = match format {
        SampleFormat::F32 => build_stream::<f32>(device, config, shared),
        SampleFormat::I16 => build_stream::<i16>(device, config, shared),
        SampleFormat::U16 => build_stream::<u16>(device, config, shared),
        SampleFormat::I32 => build_stream::<i32>(device, config, shared),
        other => return Err(format!("unsupported sample format {other:?}")),
    };
    built.map_err(|e| format!("could not build output stream: {e}"))
}

/// The playback devices this machine offers, for the output picker.
pub fn list_output_devices() -> Vec<String> {
    let host = cpal::default_host();
    let mut names: Vec<String> = host
        .output_devices()
        .map(|list| list.filter_map(|device| device.name().ok()).collect())
        .unwrap_or_default();
    names.sort_by_key(|name| name.to_lowercase());
    names.dedup();
    names
}

/// The capture devices this machine offers, for the input picker.
pub fn list_input_devices() -> Vec<String> {
    let host = cpal::default_host();
    let mut names: Vec<String> = host
        .input_devices()
        .map(|list| list.filter_map(|device| device.name().ok()).collect())
        .unwrap_or_default();
    names.sort();
    names.dedup();
    names
}

/// Own the capture stream for the life of the engine and reopen it whenever the
/// handle asks for another device.
fn input_thread(shared: Arc<Shared>, requests: std::sync::mpsc::Receiver<Option<String>>) {
    let mut stream = open_and_play(&shared, None);
    while let Ok(wanted) = requests.recv() {
        drop(stream.take());
        *shared.input_name.lock().unwrap() = None;
        shared.input_channels.store(0, Ordering::Relaxed);
        shared.input_rate.store(0, Ordering::Relaxed);
        stream = open_and_play(&shared, wanted.as_deref());
    }
}

fn open_and_play(shared: &Arc<Shared>, wanted: Option<&str>) -> Option<cpal::Stream> {
    let (stream, name, channels, rate) = match open_input(shared, wanted) {
        Ok(opened) => opened,
        Err(error) => {
            eprintln!("spicylab: no capture device: {error}");
            return None;
        }
    };
    if let Err(error) = stream.play() {
        eprintln!("spicylab: capture device {name} would not start: {error}");
        return None;
    }
    eprintln!("spicylab: capture device {name} at {rate} Hz, {channels} ch");
    *shared.input_name.lock().unwrap() = Some(name);
    shared.input_channels.store(channels as u32, Ordering::Relaxed);
    shared.input_rate.store(rate, Ordering::Relaxed);
    Some(stream)
}

/// Open a capture device by name, or the system default. Recording is paced by
/// the output clock, so whatever the input device offers is taken as it comes
/// and the take is written at the rate the device actually runs at.
fn open_input(
    shared: &Arc<Shared>,
    wanted: Option<&str>,
) -> Result<(cpal::Stream, String, u16, u32), String> {
    let host = cpal::default_host();
    let device = match wanted {
        Some(name) => host
            .input_devices()
            .ok()
            .and_then(|mut list| {
                list.find(|device| device.name().map(|n| n == name).unwrap_or(false))
            })
            .ok_or_else(|| format!("capture device '{name}' is not available"))?,
        None => host
            .default_input_device()
            .ok_or_else(|| "no default input device".to_string())?,
    };
    let name = device.name().unwrap_or_else(|_| "<unnamed>".into());
    let supported = device
        .default_input_config()
        .map_err(|e| format!("input '{name}' has no capture config: {e}"))?;
    let format = supported.sample_format();
    let mut config = supported.config();
    config.buffer_size = BufferSize::Fixed(requested_period());
    let built = match format {
        SampleFormat::F32 => build_input::<f32>(&device, &config, shared),
        SampleFormat::I16 => build_input::<i16>(&device, &config, shared),
        SampleFormat::U16 => build_input::<u16>(&device, &config, shared),
        SampleFormat::I32 => build_input::<i32>(&device, &config, shared),
        other => return Err(format!("unsupported capture format {other:?}")),
    };
    let stream = built.map_err(|e| format!("could not build the capture stream: {e}"))?;
    Ok((stream, name, config.channels, config.sample_rate.0))
}

fn build_input<T>(
    device: &cpal::Device,
    config: &StreamConfig,
    shared: &Arc<Shared>,
) -> Result<cpal::Stream, cpal::BuildStreamError>
where
    T: SizedSample,
    f32: FromSample<T>,
{
    let channels = (config.channels as usize).max(1);
    let state = shared.clone();
    device.build_input_stream(
        config,
        move |data: &[T], _info: &cpal::InputCallbackInfo| {
            if !state.recording.load(Ordering::Relaxed) || data.is_empty() {
                return;
            }
            let frames = data.len() / channels;
            let mut buf = state.rec.lock().unwrap();
            for frame in 0..frames {
                let base = frame * channels;
                let mut sum = 0.0f32;
                for channel in 0..channels {
                    sum += f32::from_sample(data[base + channel]);
                }
                buf.push(sum / channels as f32);
                if buf.len() >= MAX_RECORD_SAMPLES {
                    state.recording.store(false, Ordering::Relaxed);
                    break;
                }
            }
            state.rec_frames.store(buf.len() as u64, Ordering::Relaxed);
        },
        move |error| eprintln!("spicylab: capture stream error: {error}"),
        None,
    )
}

/// Mix one block of every track into the left and right buses.
///
/// The audio callback and the offline renderer both call this, so a file
/// exported from a project is the same signal the app plays, not a second
/// implementation that can drift from it.
#[allow(clippy::too_many_arguments)]
fn mix_tracks(
    snapshot: &Snapshot,
    dsp_map: &mut HashMap<String, TrackDsp>,
    meters: &mut HashMap<String, f32>,
    sample_rate: u32,
    frames: usize,
    sr: f32,
    base: u64,
    anchor_beats: f64,
    sec_per_beat: f64,
    master_gain: f32,
    playing: bool,
    vst_map: &HashMap<String, Arc<Mutex<vst::VstInstance>>>,
    mono: &mut Vec<f32>,
    left: &mut Vec<f32>,
    right: &mut Vec<f32>,
) {
    let _ = frames;
    let _ = sec_per_beat;
    // Where a stretch of frames falls on the timeline. With one tempo this is
    // the straight line it always was; with tempo changes the seconds are read
    // back through the map, so a change moves everything after it.
    let anchor_seconds = snapshot.tempo.seconds_at(anchor_beats);
    let beat_at_frame = |frame: u64| snapshot.tempo.beat_at(anchor_seconds + frame as f64 / sr as f64);
            // One stereo scratch pair for channels that route somewhere, and
            // one accumulator per bus. Both are made once per block.
            // Sized to the scratch buffer, not to this block: an offline render
            // hands over a full block and then plays only part of it.
            let span = mono.len();
            let mut tmp_l = vec![0.0f32; span];
            let mut tmp_r = vec![0.0f32; span];
            let mut bus_l: HashMap<String, Vec<f32>> = HashMap::new();
            let mut bus_r: HashMap<String, Vec<f32>> = HashMap::new();
            for plan in snapshot.tracks.iter().filter(|plan| plan.bus) {
                bus_l.insert(plan.id.clone(), vec![0.0f32; span]);
                bus_r.insert(plan.id.clone(), vec![0.0f32; span]);
            }
            for plan in &snapshot.tracks {
                let dsp = dsp_map
                    .entry(plan.id.clone())
                    .or_insert_with(|| TrackDsp::new(sample_rate));
                let vst_slot = vst_map.get(&plan.id).cloned();
                // An instrument plugin is the instrument: the built-in
                // oscillator and sampler stay quiet, so only one thing sounds.
                let plugin_instrument = match &vst_slot {
                    Some(slot) => slot.try_lock().map(|inst| inst.info.instrument).unwrap_or(false),
                    None => false,
                };

                // 1. clips into the mono scratch
                for sample in mono.iter_mut() {
                    *sample = 0.0;
                }
                if !playing {
                    // nothing is playing: let go of every scheduled note
                    let mut any = false;
                    for slot in dsp.gate.iter_mut() {
                        if *slot {
                            *slot = false;
                            any = true;
                        }
                    }
                    if any {
                        dsp.note_off_all();
                    }
                }
                if playing {
                    // One switch per pitch, decided once per sample. Walking the
                    // notes one by one turns a pitch off again as soon as a later
                    // note of the same pitch is not the one sounding, which is
                    // why only the last clip of a track used to come out.
                    let mut pitch_used: Vec<usize> =
                        plan.notes.iter().map(|note| note.note as usize).collect();
                    pitch_used.sort_unstable();
                    pitch_used.dedup();
                    let mut held_now = [false; 128];
                    for (index, sample) in mono.iter_mut().enumerate() {
                        let beat = beat_at_frame(base + index as u64);
                        for slot in pitch_used.iter() {
                            held_now[*slot] = false;
                        }
                        for note in &plan.notes {
                            if beat >= note.start_beat && beat < note.end_beat {
                                held_now[note.note as usize] = true;
                            }
                        }
                        for pitch in pitch_used.iter() {
                            let held = held_now[*pitch];
                            if held == dsp.gate[*pitch] {
                                continue;
                            }
                            dsp.gate[*pitch] = held;
                            let note = *pitch as u8;
                            // The velocity belongs to the note being played,
                            // and both the built-in voice and the plugin want it.
                            let vel = plan
                                .notes
                                .iter()
                                .find(|item| {
                                    item.note as usize == *pitch
                                        && beat >= item.start_beat
                                        && beat < item.end_beat
                                })
                                .map(|item| item.vel)
                                .unwrap_or(0.8);
                            if held {
                                let freq = 440.0 * 2f32.powf((note as f32 - 69.0) / 12.0);
                                dsp.note_on(note, freq, vel);
                            } else {
                                dsp.note_off(note);
                            }
                            if let Some(inst_slot) = &vst_slot {
                                if let Ok(mut inst) = inst_slot.try_lock() {
                                    if inst.info.instrument {
                                        if held {
                                            // The note's own velocity, not a fixed one.
                                            inst.note_on(
                                                note,
                                                (vel * 127.0).round().clamp(1.0, 127.0) as u8,
                                            );
                                        } else {
                                            inst.note_off(note);
                                        }
                                    }
                                }
                            }
                        }
                        for clip in &plan.clips {
                            if beat >= clip.start_beat && beat < clip.end_beat {
                                if let Some(audio) = snapshot.media.get(&clip.media_id) {
                                    // Seconds, from the tempo map: with a
                                    // tempo change the clip has to keep time
                                    // with the bars, not with one fixed tempo.
                                    let pos = (clip.offset_sec
                                        + (snapshot.tempo.seconds_at(beat) - clip.start_sec)
                                            * clip.rate)
                                        * sr as f64;
                                    let idx = pos.floor() as usize;
                                    if idx + 1 < audio.len() {
                                        let frac = (pos - idx as f64) as f32;
                                        let a = audio[idx];
                                        let b = audio[idx + 1];
                                        let mut value = a + (b - a) * frac;
                                        if clip.env_active
                                            || !plan.attack_lane.is_empty()
                                            || !plan.release_lane.is_empty()
                                        {
                                            value *= clip_envelope(clip, plan, beat, sec_per_beat);
                                        }
                                        *sample += value * clip.gain;
                                    }
                                }
                            }
                        }
                    }
                }

                // 2. instrument voices
                let sample_play = plan
                    .sample
                    .as_ref()
                    .and_then(|item| {
                        snapshot
                            .media
                            .get(&item.media_id)
                            .map(|data| (data.clone(), item.root))
                    });
                let sample_rates: [f32; 128] = std::array::from_fn(|note| {
                    match &sample_play {
                        Some((_, root)) => 2f32.powf((note as f32 - *root as f32) / 12.0),
                        None => 1.0,
                    }
                });
                if let Some(synth) = plan.synth.as_ref().filter(|_| !plugin_instrument) {
                    let attack_step = 1.0 / (synth.attack * sr);
                    let decay_step = (1.0 - synth.sustain).max(0.0001) / (synth.decay * sr);
                    let release_step = 1.0 / (synth.release * sr);
                    for sample in mono.iter_mut() {
                        let mut voice_sum = 0.0;
                        for voice in dsp.voices.iter_mut() {
                            if voice.stage == Stage::Idle {
                                continue;
                            }
                            match voice.stage {
                                Stage::Attack => {
                                    voice.env += attack_step;
                                    if voice.env >= 1.0 {
                                        voice.env = 1.0;
                                        voice.stage = Stage::Decay;
                                    }
                                }
                                Stage::Decay => {
                                    voice.env -= decay_step;
                                    if voice.env <= synth.sustain {
                                        voice.env = synth.sustain;
                                        voice.stage = Stage::Sustain;
                                    }
                                }
                                Stage::Sustain => {
                                    voice.env = synth.sustain;
                                }
                                Stage::Release => {
                                    voice.env -= release_step;
                                    if voice.env <= 0.0 {
                                        voice.env = 0.0;
                                        voice.stage = Stage::Idle;
                                        continue;
                                    }
                                }
                                Stage::Idle => {}
                            }
                            let value = if let Some((data, _)) = &sample_play {
                                let rate = sample_rates[(voice.note as usize).min(127)];
                                voice.pos += rate as f64;
                                let index = voice.pos as usize;
                                if index + 1 >= data.len() {
                                    voice.stage = Stage::Idle;
                                    voice.gate = false;
                                    0.0
                                } else {
                                    let frac = (voice.pos - index as f64) as f32;
                                    let a = data[index];
                                    let b = data[index + 1];
                                    a + (b - a) * frac
                                }
                            } else {
                                // Two oscillators, a sub an octave down and a
                                // touch of noise: what makes one SpicyLab
                                // instrument sound unlike the next.
                                let detuned = (synth.detune - 1.0).abs() > 0.0005;
                                let first = shape(voice.phase, synth.wave);
                                let mut value = if detuned { first * 0.62 } else { first };
                                if detuned {
                                    value += shape(voice.phase2, synth.wave) * 0.62;
                                }
                                if synth.sub > 0.0 {
                                    // half the phase per sample: an octave down
                                    value += (voice.phase * std::f32::consts::PI).sin()
                                        * synth.sub
                                        * 0.5;
                                }
                                if synth.noise > 0.0 {
                                    value += voice.noise() * synth.noise * 0.35;
                                }
                                if synth.cutoff > 0.0 {
                                    // the envelope opens the filter as it rises
                                    let open = 1.0 + voice.env * synth.cutoff_env * 7.0;
                                    let hz = (synth.cutoff * open).clamp(30.0, sr * 0.45);
                                    let a = 1.0 - (-TAU * hz / sr).exp();
                                    voice.lp += a * (value - voice.lp);
                                    voice.lp
                                } else {
                                    value
                                }
                            };
                            if sample_play.is_none() {
                                let step = voice.freq / sr;
                                voice.phase += step;
                                if voice.phase >= 1.0 {
                                    voice.phase -= 1.0;
                                }
                                voice.phase2 += step * synth.detune;
                                if voice.phase2 >= 1.0 {
                                    voice.phase2 -= 1.0;
                                }
                            }
                            voice_sum += value * voice.env * voice.vel;
                        }
                        *sample += voice_sum * synth.gain * 0.35;
                    }
                }

                // 3. the channel's effect chain. A frozen channel skips it: the
                // render that plays in its place already went through it.
                let fx_set = match &plan.fx_lane {
                    Some((kind, knob, lane)) => {
                        let beat = beat_at_frame(base);
                        if std::env::var("SPICYLAB_DEBUG").is_ok() && base % 22050 < 512 {
                            eprintln!(
                                "debug fx: base {base} beat {beat:.3} value {:?} knob {kind}:{knob}",
                                lane_value(lane, beat)
                            );
                        }
                        match lane_value(lane, beat)
                            .and_then(|value| fx::with_knob(&plan.fx, kind, knob, value))
                        {
                            Some(set) => set,
                            None => plan.fx,
                        }
                    }
                    None => plan.fx,
                };
                if !plan.frozen {
                    for sample in mono.iter_mut() {
                        *sample = dsp.fx.process(*sample, &fx_set);
                    }
                }

                // 4. the channel's VST3 plugin, when one is loaded. An
                // instrument adds its own sound; an effect replaces the signal.
                if !plan.frozen {
                    if let Some(slot) = &vst_slot {
                        if let Ok(mut inst) = slot.try_lock() {
                            let instrument = inst.info.instrument;
                            inst.process_mono(&mut mono[..frames], instrument);
                        }
                    }
                }

                // 5. gain, pan, meters
                // A channel that plays into a bus, or feeds a send, is built on
                // its own first so one signal can reach more than one place.
                let routed = plan.output.is_some() || !plan.sends.is_empty();
                // The master gain is applied once, on the way out: a channel
                // that goes through a bus gets it at the bus, not here as well.
                let own_gain = if routed { 1.0 } else { master_gain };
                let gain = plan.gain * own_gain;
                let pan = plan.pan;
                let left_gain = gain * ((1.0 - pan) * 0.5).sqrt();
                let right_gain = gain * ((1.0 + pan) * 0.5).sqrt();
                let automated = !plan.gain_lane.is_empty() || !plan.pan_lane.is_empty();
                let mut peak = 0.0f32;
                for (index, sample) in mono.iter().enumerate() {
                    let value = *sample;
                    let (l, r) = if automated {
                        // Automation is followed sample by sample, so a ramp is
                        // a ramp and not a staircase of blocks.
                        let beat = beat_at_frame(base + index as u64);
                        let gain = match lane_value(&plan.gain_lane, beat) {
                            Some(value) => plan.gain * value.clamp(0.0, 2.0) * own_gain,
                            None => gain,
                        };
                        let pan = lane_value(&plan.pan_lane, beat)
                            .map(|value| value.clamp(-1.0, 1.0))
                            .unwrap_or(pan);
                        let left_gain = gain * ((1.0 - pan) * 0.5).sqrt();
                        let right_gain = gain * ((1.0 + pan) * 0.5).sqrt();
                        (value * left_gain, value * right_gain)
                    } else {
                        (value * left_gain, value * right_gain)
                    };
                    if routed {
                        tmp_l[index] = l;
                        tmp_r[index] = r;
                    } else {
                        left[index] += l;
                        right[index] += r;
                    }
                    if value.abs() > peak {
                        peak = value.abs();
                    }
                }
                if routed {
                    // The main output first, then every send on top of it.
                    let mut feeds: Vec<(Option<String>, f32)> =
                        Vec::with_capacity(plan.sends.len() + 1);
                    feeds.push((plan.output.clone(), 1.0));
                    for send in &plan.sends {
                        feeds.push((Some(send.0.clone()), send.1));
                    }
                    for (target, level) in feeds {
                        match target {
                            Some(id) if bus_l.contains_key(&id) => {
                                if let (Some(bl), Some(br)) =
                                    (bus_l.get_mut(&id), bus_r.get_mut(&id))
                                {
                                    for index in 0..span.min(bl.len()).min(br.len()) {
                                        bl[index] += tmp_l[index] * level;
                                        br[index] += tmp_r[index] * level;
                                    }
                                }
                            }
                            // The master, or an output naming a channel that is
                            // no longer there, lands on the master.
                            _ => {
                                for index in 0..span {
                                    left[index] += tmp_l[index] * level;
                                    right[index] += tmp_r[index] * level;
                                }
                            }
                        }
                    }
                }
                meters.insert(plan.id.clone(), peak);
            }

            // 6. the buses: what played into them, then their own chain, fader
            // and pan, then the master.
            for plan in snapshot.tracks.iter().filter(|plan| plan.bus) {
                let Some(mut bl) = bus_l.remove(&plan.id) else {
                    continue;
                };
                let Some(mut br) = bus_r.remove(&plan.id) else {
                    continue;
                };
                let dsp = dsp_map
                    .entry(plan.id.clone())
                    .or_insert_with(|| TrackDsp::new(sample_rate));
                for index in 0..frames {
                    bl[index] = dsp.fx.process(bl[index], &plan.fx);
                    br[index] = dsp.fx.process(br[index], &plan.fx);
                }
                if let Some(slot) = vst_map.get(&plan.id) {
                    if let Ok(mut inst) = slot.try_lock() {
                        inst.process_stereo(&mut bl[..frames], &mut br[..frames]);
                    }
                }
                let gain = plan.gain * master_gain;
                let left_gain = gain * ((1.0 - plan.pan) * 0.5).sqrt();
                let right_gain = gain * ((1.0 + plan.pan) * 0.5).sqrt();
                let mut peak = 0.0f32;
                for index in 0..frames {
                    peak = peak.max(bl[index].abs()).max(br[index].abs());
                    left[index] += bl[index] * left_gain;
                    right[index] += br[index] * right_gain;
                }
                meters.insert(plan.id.clone(), peak);
            }
}

fn build_stream<T>(
    device: &cpal::Device,
    config: &StreamConfig,
    shared: &Arc<Shared>,
) -> Result<cpal::Stream, cpal::BuildStreamError>
where
    T: SizedSample + FromSample<f32>,
{
    let channels = config.channels as usize;
    let sr = config.sample_rate.0 as f32;
    let step = TAU * TEST_TONE_HZ / sr;
    let state = shared.clone();
    let mut phase: f32 = 0.0;
    // metronome click state, carried across callbacks
    let mut click_left: usize = 0;
    let mut click_phase: f32 = 0.0;
    let mut click_step: f32 = 0.0;
    let mut click_amp: f32 = 0.0;
    // count-in beat the click last fired on
    let mut count_beat: i64 = i64::MIN;
    let mut last_beat: i64 = i64::MIN;

    // master effect chains, one per side, kept across callbacks
    let mut master_l = fx::FxChain::new(sr);
    let mut master_r = fx::FxChain::new(sr);

    // scratch buffers, reused every callback
    let mut mono: Vec<f32> = Vec::with_capacity(8192);
    let mut left: Vec<f32> = Vec::with_capacity(8192);
    let mut right: Vec<f32> = Vec::with_capacity(8192);

    device.build_output_stream(
        config,
        move |data: &mut [T], _info: &cpal::OutputCallbackInfo| {
            let playing = state.playing.load(Ordering::Relaxed);
            let tone = playing && state.test_tone.load(Ordering::Relaxed);
            let frames = data.len() / channels;
            let snapshot = state.snapshot.lock().unwrap().clone();
            let mut anchor_beats = state.clock.lock().unwrap().anchor_beats;
            let base = state.play_frames.load(Ordering::Relaxed);
            // Where this block starts on the timeline, read through the tempo
            // map, and the tempo in force there: a change moves the click and
            // everything else scheduled from this block.
            let block_beat = snapshot
                .tempo
                .beat_at(snapshot.tempo.seconds_at(anchor_beats) + base as f64 / sr as f64);
            let bpm = snapshot.tempo.tempo_at(block_beat);
            let sec_per_beat = 60.0 / bpm;
            let count_len = state.count_in_len.load(Ordering::Relaxed);
            let frames_per_beat = sr as f64 * sec_per_beat;
            let time_sig = snapshot.time_sig;
            let pulses_per_bar = time_sig[0].max(1) as i64;
            let frames_per_pulse =
                frames_per_beat * 4.0 / time_sig[1].max(1) as f64;

            // Loop region: when the playhead reaches the end, put it back at the
            // start by re-anchoring the clock, so the beat the mixer reads next
            // block is the loop's first beat.
            let loop_on = state.loop_on.load(Ordering::Relaxed);
            if playing && loop_on {
                let loop_start = f64::from_bits(state.loop_start_bits.load(Ordering::Relaxed));
                let loop_end = f64::from_bits(state.loop_end_bits.load(Ordering::Relaxed));
                let span = loop_end - loop_start;
                if span > 0.01 {
                    let now = block_beat;
                    if now >= loop_end {
                        let wrapped = loop_start + (now - loop_start) % span;
                        {
                            let mut clock = state.clock.lock().unwrap();
                            clock.anchor_beats = wrapped;
                            clock.anchor_frames = base;
                        }
                        anchor_beats = wrapped;
                    }
                }
            }
            let master_gain = f32::from_bits(state.master_gain_bits.load(Ordering::Relaxed));

            mono.clear();
            mono.resize(frames, 0.0);
            left.clear();
            left.resize(frames, 0.0);
            right.clear();
            right.resize(frames, 0.0);

            // note events from the UI
            {
                let mut pending = state.notes.lock().unwrap();
                if !pending.is_empty() {
                    let mut dsp = state.dsp.lock().unwrap();
                    for event in pending.drain(..) {
                        if event.note == 255 {
                            for track in dsp.values_mut() {
                                for voice in track.voices.iter_mut() {
                                    if voice.stage != Stage::Idle {
                                        voice.gate = false;
                                        voice.stage = Stage::Release;
                                    }
                                }
                            }
                            // Plugin instruments hold their own note state, so
                            // stop and pause have to tell them too, or a held
                            // note keeps sounding after the transport stops.
                            for slot in state.vst.lock().unwrap().values() {
                                if let Ok(mut inst) = slot.try_lock() {
                                    if inst.info.instrument {
                                        for note in 0..128u8 {
                                            inst.note_off(note);
                                        }
                                    }
                                }
                            }
                            continue;
                        }
                        let entry = dsp
                            .entry(event.track_id.clone())
                            .or_insert_with(|| TrackDsp::new(state.sample_rate));
                        if event.on {
                            let freq = 440.0
                                * 2f32.powf((event.note as f32 - 69.0) / 12.0);
                            entry.note_on(event.note, freq, event.vel.max(0.05));
                        } else {
                            entry.note_off(event.note);
                        }
                        if let Some(slot) = state.vst.lock().unwrap().get(&event.track_id).cloned() {
                            if let Ok(mut inst) = slot.try_lock() {
                                if inst.info.instrument {
                                    if event.on {
                                        inst.note_on(event.note, (event.vel * 127.0).round().clamp(1.0, 127.0) as u8);
                                    } else {
                                        inst.note_off(event.note);
                                    }
                                }
                            }
                        }
                    }
                }
            }

            let mut meters = state.meters.lock().unwrap();
            meters.clear();

            let vst_map = state.vst.lock().unwrap();
            let master_vst = vst_map.get("master").cloned();
            {
                let mut dsp_map = state.dsp.lock().unwrap();
                mix_tracks(
                    &snapshot,
                    &mut dsp_map,
                    &mut meters,
                    state.sample_rate,
                    frames,
                    sr,
                    base,
                    anchor_beats,
                    sec_per_beat,
                    master_gain,
                    playing,
                    &vst_map,
                    &mut mono,
                    &mut left,
                    &mut right,
                );
            }

            // the master bus's VST3 plugin runs before the built-in master
            // effects, so both are heard on every frame
            if let Some(slot) = master_vst.as_ref() {
                if let Ok(mut inst) = slot.try_lock() {
                    inst.process_stereo(&mut left[..frames], &mut right[..frames]);
                }
            }

            let click_on = playing && state.metronome.load(Ordering::Relaxed);
            let mut master_peak = 0.0f32;
            for index in 0..frames {
                let mut l = left[index];
                let mut r = right[index];
                if click_on {
                    let beat_pos =
                        anchor_beats + (base + index as u64) as f64 / sr as f64 / sec_per_beat;
                    let beat =
                        (beat_pos * (time_sig[1].max(1) as f64 / 4.0)).floor() as i64;
                    if beat != last_beat {
                        last_beat = beat;
                        let downbeat = beat.rem_euclid(pulses_per_bar) == 0;
                        click_step =
                            TAU * (if downbeat { 1760.0 } else { 1100.0 }) / sr;
                        click_phase = 0.0;
                        click_amp = if downbeat { 0.3 } else { 0.18 };
                        click_left = (sr * 0.045) as usize;
                    }
                }
                // Count-in: the click runs with the transport parked, and the
                // capture and the clock start on the beat after the last one.
                let mut count_left = state.count_in_left.load(Ordering::Relaxed);
                if count_left > 0 {
                    let beat =
                        (count_len.saturating_sub(count_left) as f64 / frames_per_pulse) as i64;
                    if beat != count_beat {
                        count_beat = beat;
                        let downbeat = beat.rem_euclid(pulses_per_bar) == 0;
                        click_step = TAU * (if downbeat { 1760.0 } else { 1100.0 }) / sr;
                        click_phase = 0.0;
                        click_amp = if downbeat { 0.3 } else { 0.18 };
                        click_left = (sr * 0.045) as usize;
                    }
                    count_left -= 1;
                    state.count_in_left.store(count_left, Ordering::Relaxed);
                    if count_left == 0 {
                        state.count_in_active.store(false, Ordering::Relaxed);
                        state.recording.store(true, Ordering::Relaxed);
                        state.playing.store(true, Ordering::Relaxed);
                    }
                }
                if click_left > 0 {
                    let env = click_left as f32 / (sr * 0.045).max(1.0);
                    let click = click_phase.sin() * click_amp * env * env;
                    click_phase += click_step;
                    click_left -= 1;
                    l += click;
                    r += click;
                }
                if tone {
                    let value = TEST_TONE_AMP * phase.sin();
                    phase += step;
                    if phase >= TAU {
                        phase -= TAU;
                    }
                    l += value;
                    r += value;
                }
                l = master_l.process(l, &snapshot.master_fx);
                r = master_r.process(r, &snapshot.master_fx);
                l = l.clamp(-1.0, 1.0);
                r = r.clamp(-1.0, 1.0);
                let peak = l.abs().max(r.abs());
                if peak > master_peak {
                    master_peak = peak;
                }
                let frame = &mut data[index * channels..(index + 1) * channels];
                if channels == 1 {
                    frame[0] = T::from_sample((l + r) * 0.5);
                } else {
                    for (channel, out) in frame.iter_mut().enumerate() {
                        let value = if channel % 2 == 0 { l } else { r };
                        *out = T::from_sample(value);
                    }
                }
            }
            *state.master_peak.lock().unwrap() = master_peak;
            state
                .peak_bits
                .store(master_peak.to_bits(), Ordering::Relaxed);
            drop(meters);

            let block = frames as u64;
            if state.period_frames.load(Ordering::Relaxed) == 0 {
                state.period_frames.store(block as u32, Ordering::Relaxed);
            }
            state.stream_frames.fetch_add(block, Ordering::Relaxed);
            if playing {
                state.play_frames.fetch_add(block, Ordering::Relaxed);
            }

            if state.software_paced.load(Ordering::Relaxed) {
                let start = *state.stream_start.lock().unwrap();
                if let Some(start) = start {
                    let total = state.stream_frames.load(Ordering::Relaxed);
                    let target =
                        Duration::from_secs_f64(total as f64 / state.sample_rate as f64);
                    let elapsed = start.elapsed();
                    if target > elapsed {
                        std::thread::sleep(target - elapsed);
                    }
                }
            }
        },
        move |err| eprintln!("spicylab audio stream error: {err}"),
        None,
    )
}

fn pick_device(host: &cpal::Host, want: &str) -> Result<cpal::Device, String> {
    let mut names = Vec::new();
    if let Ok(devices) = host.output_devices() {
        for device in devices {
            let name = device.name().unwrap_or_default();
            if name == want {
                return Ok(device);
            }
            names.push(name);
        }
    }
    // Never substitute another device here: a silent fallback hides the real error.
    Err(format!("no output device '{want}' (available: {names:?})"))
}

/// Open the ALSA "default" PCM and negotiate hardware parameters. That is what
/// really connects to the server, so a dead pulse/pipewire socket shows up as a
/// failure instead of a config that merely parses.
#[cfg(target_os = "linux")]
pub fn default_device_probe() -> bool {
    use alsa::pcm::{Access, Format, HwParams, PCM};
    use alsa::{Direction, ValueOr};

    let pcm = match PCM::new("default", Direction::Playback, false) {
        Ok(pcm) => pcm,
        Err(_) => return false,
    };
    let hwp = match HwParams::any(&pcm) {
        Ok(hwp) => hwp,
        Err(_) => return false,
    };
    let rate = hwp.get_rate_min().unwrap_or(48_000);
    let _ = hwp.set_channels(2);
    let _ = hwp.set_rate(rate, ValueOr::Nearest);
    let _ = hwp.set_format(Format::FloatLE);
    let _ = hwp.set_access(Access::RWInterleaved);
    pcm.hw_params(&hwp).is_ok()
}

/// Off Linux there is no ALSA. Ask the audio host (WASAPI on Windows,
/// CoreAudio on macOS) whether the default output device opens with a config.
#[cfg(not(target_os = "linux"))]
pub fn default_device_probe() -> bool {
    use cpal::traits::{DeviceTrait, HostTrait};
    let host = cpal::default_host();
    match host.default_output_device() {
        Some(device) => device.default_output_config().is_ok(),
        None => false,
    }
}

/// Ask a fresh child process whether the system default device works.
fn system_default_works() -> bool {
    let exe = match std::env::current_exe() {
        Ok(exe) => exe,
        Err(_) => return false,
    };
    match std::process::Command::new(exe)
        .arg("--probe-audio")
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .status()
    {
        Ok(status) => status.success(),
        Err(_) => false,
    }
}

/// Is there any real audio device? Hardware in /dev/snd, or a pulse/pipewire
/// server we can talk to. Cheap on purpose: no ALSA call, no device opened.
fn real_device_present() -> bool {
    if let Ok(entries) = std::fs::read_dir("/dev/snd") {
        if entries.flatten().next().is_some() {
            return true;
        }
    }
    false
}

/// Our own uid, read from /proc so no extra dependency is needed.
fn current_uid() -> Option<u32> {
    let status = std::fs::read_to_string("/proc/self/status").ok()?;
    for line in status.lines() {
        if let Some(rest) = line.strip_prefix("Uid:") {
            return rest.split_whitespace().next()?.parse().ok();
        }
    }
    None
}

/// A GUI app launched from a plain shell has no session environment, and then
/// ALSA's pulse plugin falls back to TCP localhost:4713. Point it at the user's
/// own runtime dir and socket instead.
fn bootstrap_session_env() {
    if std::env::var("XDG_RUNTIME_DIR").is_ok() {
        return;
    }
    let uid = match current_uid() {
        Some(uid) => uid,
        None => return,
    };
    let dir = PathBuf::from(format!("/run/user/{uid}"));
    let socket = dir.join("pulse/native");
    if socket.exists() {
        std::env::set_var("XDG_RUNTIME_DIR", &dir);
        if std::env::var("PULSE_SERVER").is_err() {
            std::env::set_var("PULSE_SERVER", format!("unix:{}", socket.display()));
        }
    }
}

/// Rewritten every run and per uid: a stale copy must never win.
fn headless_conf_path() -> Option<PathBuf> {
    let uid = current_uid().unwrap_or(0);
    let path = std::env::temp_dir().join(format!("spicylab-alsa-headless-{uid}.conf"));
    if std::fs::write(&path, HEADLESS_ALSA_CONF).is_err() {
        return None;
    }
    Some(path)
}
