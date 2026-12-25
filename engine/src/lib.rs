//! SpicyLab audio engine.
//!
//! Owns the output device, the transport clock and the real audio callback.
//! The desktop app talks to this through a handful of methods; the callback is
//! the only place audio is produced.
//!
//! Transport position comes from frames the device actually consumed, so the
//! playhead in the UI follows audio time rather than a UI animation.

use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use cpal::{BufferSize, FromSample, SampleFormat, SizedSample, StreamConfig};
use serde::Serialize;
use std::f32::consts::TAU;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

/// ALSA config used when the machine has no sound card at all.
pub const HEADLESS_ALSA_CONF: &str = include_str!("../alsa/headless-null.conf");

pub const TEST_TONE_HZ: f32 = 440.0;
/// -18 dBFS, so the diagnostic tone is audible but nowhere near clipping.
pub const TEST_TONE_AMP: f32 = 0.125;

const BEATS_PER_BAR: f64 = 4.0;
const PPQ: f64 = 960.0;
const REQUESTED_PERIOD: u32 = 512;

#[derive(Debug, Clone, Serialize)]
pub struct EngineStatus {
    pub device: String,
    pub host: String,
    pub sample_rate: u32,
    pub channels: u16,
    pub period_frames: u32,
    pub headless: bool,
    /// "device" when the driver paces the callback, "software clock" when we do.
    pub paced_by: String,
    pub alsa_conf: Option<String>,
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
}

struct Clock {
    bpm: f64,
    anchor_frames: u64,
    anchor_beats: f64,
}

struct Shared {
    playing: AtomicBool,
    test_tone: AtomicBool,
    software_paced: AtomicBool,
    /// frames handed to the device since the stream started (pacing reference)
    stream_frames: AtomicU64,
    /// frames rendered since the last play (transport position)
    play_frames: AtomicU64,
    period_frames: AtomicU32,
    peak_bits: AtomicU32,
    sample_rate: u32,
    #[allow(dead_code)]
    channels: u16,
    stream_start: Mutex<Option<Instant>>,
    clock: Mutex<Clock>,
}

pub struct Engine {
    shared: Arc<Shared>,
    _stream: cpal::Stream,
    status: EngineStatus,
}

impl Engine {
    /// Open the output device and start the callback.
    ///
    /// On a machine without `/dev/snd` this falls back to the bundled ALSA
    /// config (null + file sinks) and paces the callback in software, so the
    /// transport still runs in real time.
    pub fn new() -> Result<Self, String> {
        let (headless, alsa_conf) = resolve_alsa();
        if let Some(path) = &alsa_conf {
            std::env::set_var("ALSA_CONFIG_PATH", path);
        }

        let host = cpal::default_host();
        let device = if headless {
            pick_device(&host, "spicylab_null")?
        } else {
            host.default_output_device()
                .ok_or_else(|| "no default output device".to_string())?
        };
        let device_name = device.name().unwrap_or_else(|_| "<unnamed>".into());

        let supported = device
            .default_output_config()
            .map_err(|e| format!("device '{device_name}' has no output config: {e}"))?;
        let format = supported.sample_format();
        let mut config = supported.config();
        config.buffer_size = BufferSize::Fixed(REQUESTED_PERIOD);

        let shared = Arc::new(Shared {
            playing: AtomicBool::new(false),
            test_tone: AtomicBool::new(false),
            software_paced: AtomicBool::new(false),
            stream_frames: AtomicU64::new(0),
            play_frames: AtomicU64::new(0),
            period_frames: AtomicU32::new(0),
            peak_bits: AtomicU32::new(0),
            sample_rate: config.sample_rate.0,
            channels: config.channels,
            stream_start: Mutex::new(None),
            clock: Mutex::new(Clock {
                bpm: 120.0,
                anchor_frames: 0,
                anchor_beats: 0.0,
            }),
        });

        // Small period for a responsive meter; fall back to the device default.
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
            alsa_conf: alsa_conf.map(|p| p.display().to_string()),
        };

        Ok(Self {
            shared,
            _stream: stream,
            status,
        })
    }

    /// A Send + Sync control surface. The device stream stays on the thread
    /// that owns this value, so the handle can be handed to the UI.
    pub fn handle(&self) -> EngineHandle {
        EngineHandle {
            shared: self.shared.clone(),
            status: self.status.clone(),
        }
    }
}

/// Open the device and keep it running on a dedicated thread for the life of
/// the process, returning the handle the app talks to.
///
/// A CPAL stream belongs to the thread that opened it, so the device is opened
/// inside this thread and never leaves it. Everything the UI touches lives in
/// the shared state behind the handle.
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

    match rx.recv_timeout(Duration::from_secs(10)) {
        Ok(result) => result,
        Err(e) => Err(format!("audio thread did not report back: {e}")),
    }
}

/// Handle to a running engine. Cloning is cheap; every method is thread safe.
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
        {
            let mut clock = self.shared.clock.lock().unwrap();
            clock.anchor_frames = 0;
            clock.anchor_beats = 0.0;
        }
        self.shared.play_frames.store(0, Ordering::Relaxed);
        self.shared.playing.store(true, Ordering::Relaxed);
    }

    pub fn stop(&self) {
        self.shared.playing.store(false, Ordering::Relaxed);
        self.shared.play_frames.store(0, Ordering::Relaxed);
        let mut clock = self.shared.clock.lock().unwrap();
        clock.anchor_frames = 0;
        clock.anchor_beats = 0.0;
    }

    /// Change tempo without jumping the playhead: beats so far are frozen and
    /// the new tempo applies from the current frame on.
    pub fn set_tempo(&self, bpm: f64) -> f64 {
        let bpm = if bpm.is_finite() {
            bpm.clamp(20.0, 300.0)
        } else {
            120.0
        };
        let frames = self.shared.play_frames.load(Ordering::Relaxed);
        let sr = self.status.sample_rate as f64;
        let mut clock = self.shared.clock.lock().unwrap();
        let beats = clock.anchor_beats
            + frames.saturating_sub(clock.anchor_frames) as f64 / sr * clock.bpm / 60.0;
        clock.anchor_frames = frames;
        clock.anchor_beats = beats;
        clock.bpm = bpm;
        bpm
    }

    pub fn set_test_tone(&self, on: bool) {
        self.shared.test_tone.store(on, Ordering::Relaxed);
    }

    pub fn state(&self) -> TransportState {
        let frames = self.shared.play_frames.load(Ordering::Relaxed);
        let sr = self.status.sample_rate as f64;
        let (bpm, beats) = {
            let clock = self.shared.clock.lock().unwrap();
            let beats = clock.anchor_beats
                + frames.saturating_sub(clock.anchor_frames) as f64 / sr * clock.bpm / 60.0;
            (clock.bpm, beats)
        };
        let peak = f32::from_bits(self.shared.peak_bits.load(Ordering::Relaxed));

        TransportState {
            playing: self.shared.playing.load(Ordering::Relaxed),
            seconds: frames as f64 / sr,
            beats,
            bars: (beats / BEATS_PER_BAR).floor() as u32 + 1,
            beat_in_bar: (beats % BEATS_PER_BAR).floor() as u32 + 1,
            ticks: (beats.fract() * PPQ) as u32,
            frames,
            peak,
            peak_db: 20.0 * peak.max(1e-9).log10(),
            tempo: bpm,
            test_tone: self.shared.test_tone.load(Ordering::Relaxed),
        }
    }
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

    device.build_output_stream(
        config,
        move |data: &mut [T], _info: &cpal::OutputCallbackInfo| {
            let playing = state.playing.load(Ordering::Relaxed);
            let tone = playing && state.test_tone.load(Ordering::Relaxed);
            let mut peak = 0.0f32;

            for frame in data.chunks_mut(channels) {
                let sample = if tone {
                    let value = TEST_TONE_AMP * phase.sin();
                    phase += step;
                    if phase >= TAU {
                        phase -= TAU;
                    }
                    value
                } else {
                    0.0
                };
                for out in frame.iter_mut() {
                    *out = T::from_sample(sample);
                }
                if sample.abs() > peak {
                    peak = sample.abs();
                }
            }

            let frames = (data.len() / channels) as u64;
            if state.period_frames.load(Ordering::Relaxed) == 0 {
                state
                    .period_frames
                    .store(frames as u32, Ordering::Relaxed);
            }
            state.stream_frames.fetch_add(frames, Ordering::Relaxed);
            if playing {
                state.play_frames.fetch_add(frames, Ordering::Relaxed);
            }
            state.peak_bits.store(peak.to_bits(), Ordering::Relaxed);

            // Software clock: a null/file sink never blocks, so without this the
            // callback free-runs and the transport would fly past real time.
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
    host.default_output_device()
        .ok_or_else(|| format!("no output device '{want}' (available: {names:?})"))
}

/// Pick the ALSA config: an explicit one, the bundled headless one when the
/// machine has no sound card, or the system default.
fn resolve_alsa() -> (bool, Option<PathBuf>) {
    if let Ok(path) = std::env::var("SPICYLAB_ALSA_CONF") {
        return (true, Some(PathBuf::from(path)));
    }
    if Path::new("/dev/snd").exists() {
        return (false, None);
    }
    let path = std::env::temp_dir().join("spicylab-alsa-headless.conf");
    if !path.exists() && std::fs::write(&path, HEADLESS_ALSA_CONF).is_err() {
        return (false, None);
    }
    (true, Some(path))
}
