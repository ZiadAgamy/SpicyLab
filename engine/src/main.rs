// SpicyLab engine — phase 1: real audio output through CPAL.
//
// What it does: enumerates output devices, opens one (the default, or the one
// named with --device), plays a sine tone for a fixed time, captures every
// sample the audio callback produced into a WAV file, and reports what the
// stream actually did (callbacks, frames, peak, RMS, measured frequency).
//
// Usage:
//   spicylab-engine --list
//   spicylab-engine --device null --freq 440 --seconds 2 --amp 0.25 --wav tone.wav

use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use cpal::{FromSample, SampleFormat, SizedSample, StreamConfig};
use std::f32::consts::TAU;
use std::io::Write;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

struct Opts {
    list: bool,
    headless: bool,
    device: Option<String>,
    freq: f32,
    seconds: f32,
    amp: f32,
    wav: String,
}

/// ALSA config that gives this machine software PCM devices when it has no
/// sound card. Looked up next to the project so `--headless` works from the
/// crate directory or from target/release.
fn find_headless_conf() -> Option<std::path::PathBuf> {
    let mut cands = Vec::new();
    if let Ok(p) = std::env::var("SPICYLAB_ALSA_CONF") {
        cands.push(std::path::PathBuf::from(p));
    }
    cands.push(std::path::PathBuf::from("alsa/headless-null.conf"));
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            // workspace layout: <repo>/target/release -> <repo>/engine/alsa
            cands.push(dir.join("../../engine/alsa/headless-null.conf"));
            cands.push(dir.join("../../alsa/headless-null.conf"));
            cands.push(dir.join("alsa/headless-null.conf"));
        }
    }
    cands.into_iter().find(|p| p.exists())
}

fn parse_args() -> Result<Opts, String> {
    let mut o = Opts {
        list: false,
        headless: false,
        device: None,
        freq: 440.0,
        seconds: 2.0,
        amp: 0.25,
        wav: "spicylab-test-tone.wav".to_string(),
    };
    let mut args = std::env::args().skip(1);
    while let Some(a) = args.next() {
        match a.as_str() {
            "--list" => o.list = true,
            "--headless" => o.headless = true,
            "--device" => o.device = Some(args.next().ok_or("--device needs a value")?),
            "--freq" => o.freq = args.next().ok_or("--freq needs a value")?.parse().map_err(|e| format!("--freq: {e}"))?,
            "--seconds" => o.seconds = args.next().ok_or("--seconds needs a value")?.parse().map_err(|e| format!("--seconds: {e}"))?,
            "--amp" => o.amp = args.next().ok_or("--amp needs a value")?.parse().map_err(|e| format!("--amp: {e}"))?,
            "--wav" => o.wav = args.next().ok_or("--wav needs a value")?,
            "-h" | "--help" => {
                println!("usage: spicylab-engine [--list] [--headless] [--device NAME] [--freq HZ] [--seconds S] [--amp 0..1] [--wav PATH]");
                println!("  --headless  use the ALSA null/file PCM devices from alsa/headless-null.conf (no sound card needed)");
                std::process::exit(0);
            }
            other => return Err(format!("unknown argument: {other}")),
        }
    }
    if o.freq <= 0.0 || o.seconds <= 0.0 || o.amp <= 0.0 {
        return Err("--freq, --seconds and --amp must be positive".into());
    }
    Ok(o)
}

fn write_wav(path: &str, sample_rate: u32, samples: &[f32]) -> std::io::Result<()> {
    let mut f = std::io::BufWriter::new(std::fs::File::create(path)?);
    let data_len = (samples.len() * 2) as u32;
    f.write_all(b"RIFF")?;
    f.write_all(&(36 + data_len).to_le_bytes())?;
    f.write_all(b"WAVEfmt ")?;
    f.write_all(&16u32.to_le_bytes())?; // fmt chunk size
    f.write_all(&1u16.to_le_bytes())?; // PCM
    f.write_all(&1u16.to_le_bytes())?; // mono
    f.write_all(&sample_rate.to_le_bytes())?;
    f.write_all(&(sample_rate * 2).to_le_bytes())?; // byte rate
    f.write_all(&2u16.to_le_bytes())?; // block align
    f.write_all(&16u16.to_le_bytes())?; // bits per sample
    f.write_all(b"data")?;
    f.write_all(&data_len.to_le_bytes())?;
    for s in samples {
        let v = (s.clamp(-1.0, 1.0) * 32767.0) as i16;
        f.write_all(&v.to_le_bytes())?;
    }
    f.flush()
}

/// Render into a stream whose sample type is T, capture mono channel 0, report.
fn run<T>(device: &cpal::Device, config: &StreamConfig, opts: &Opts, label: &str)
where
    T: SizedSample + FromSample<f32>,
{
    let channels = config.channels as usize;
    let sr = config.sample_rate.0;
    let step = TAU * opts.freq / sr as f32;
    let target = (opts.seconds as f64 * sr as f64).ceil() as usize;

    let captured: Arc<Mutex<Vec<f32>>> = Arc::new(Mutex::new(Vec::with_capacity(target)));
    let callbacks = Arc::new(AtomicU64::new(0));
    let frames_seen = Arc::new(AtomicU64::new(0));
    let frames_per_callback = Arc::new(AtomicU64::new(0));

    let (cap_c, cb_c, fr_c, fpc_c) = (
        captured.clone(),
        callbacks.clone(),
        frames_seen.clone(),
        frames_per_callback.clone(),
    );
    let amp = opts.amp;
    let mut phase: f32 = 0.0;

    let stream = device
        .build_output_stream(
            config,
            move |data: &mut [T], _info: &cpal::OutputCallbackInfo| {
                if cb_c.fetch_add(1, Ordering::Relaxed) == 0 {
                    // first callback: this is the period size ALSA actually gave us
                    fpc_c.store((data.len() / channels) as u64, Ordering::Relaxed);
                }
                fr_c.fetch_add((data.len() / channels) as u64, Ordering::Relaxed);
                let mut v = cap_c.lock().unwrap();
                for frame in data.chunks_mut(channels) {
                    let s = amp * phase.sin();
                    phase += step;
                    if phase >= TAU {
                        phase -= TAU;
                    }
                    for smp in frame.iter_mut() {
                        *smp = T::from_sample(s);
                    }
                    if v.len() < target {
                        v.push(s);
                    }
                }
            },
            move |err| eprintln!("stream error: {err}"),
            None,
        )
        .expect("failed to build output stream");

    let t0 = Instant::now();
    stream.play().expect("failed to start stream");
    std::thread::sleep(Duration::from_millis((opts.seconds * 1000.0) as u64 + 300));
    drop(stream); // stops the stream
    let wall = t0.elapsed().as_secs_f64();

    let samples = captured.lock().unwrap().clone();
    let n = samples.len();
    let peak = samples.iter().fold(0.0f32, |m, s| m.max(s.abs()));
    let rms = if n > 0 {
        (samples.iter().map(|s| s * s).sum::<f32>() / n as f32).sqrt()
    } else {
        0.0
    };
    let nonzero = samples.iter().filter(|s| s.abs() > 1e-6).count();
    // Frequency from zero crossings: crossings / (2 * duration).
    let mut crossings = 0usize;
    for w in samples.windows(2) {
        if (w[0] <= 0.0 && w[1] > 0.0) || (w[0] >= 0.0 && w[1] < 0.0) {
            crossings += 1;
        }
    }
    let dur = n as f64 / sr as f64;
    let measured_freq = if dur > 0.0 { crossings as f64 / (2.0 * dur) } else { 0.0 };

    if let Err(e) = write_wav(&opts.wav, sr, &samples) {
        eprintln!("failed to write wav {}: {e}", opts.wav);
    }

    println!();
    println!("--- render report ---");
    println!("device             : {label}");
    println!("sample_rate        : {sr} Hz");
    println!("channels           : {channels}");
    println!("sample_format      : {:?}", std::any::type_name::<T>());
    println!("buffer_size        : {:?}", config.buffer_size);
    println!(
        "frames_per_callback: {}",
        frames_per_callback.load(Ordering::Relaxed)
    );
    println!("callbacks          : {}", callbacks.load(Ordering::Relaxed));
    println!("frames_seen        : {}", frames_seen.load(Ordering::Relaxed));
    println!("frames_captured    : {n}");
    println!("duration           : {dur:.4} s (wall {wall:.4} s)");
    println!("peak               : {peak:.6}");
    println!("rms                : {rms:.6}");
    println!("nonzero_samples    : {nonzero} / {n}");
    println!("measured_freq      : {measured_freq:.2} Hz (target {:.2})", opts.freq);
    println!("wav                : {}", opts.wav);
    let realtime_frames = sr as f64 * wall;
    let seen = frames_seen.load(Ordering::Relaxed) as f64;
    if realtime_frames > 0.0 && seen > realtime_frames * 1.5 {
        println!(
            "note               : device did not pace the callback ({:.0}x realtime frames); \
             the null/file sink has no clock. Captured audio is still {:.4} s at {sr} Hz.",
            seen / realtime_frames,
            dur
        );
    }
    println!(
        "RESULT {}",
        format!(
            "{{\"device\":\"{label}\",\"sample_rate\":{sr},\"channels\":{channels},\"buffer_size\":\"{:?}\",\"frames_per_callback\":{},\"callbacks\":{},\"frames_seen\":{},\"frames_captured\":{n},\"duration_s\":{dur:.4},\"wall_s\":{wall:.4},\"peak\":{peak:.6},\"rms\":{rms:.6},\"nonzero\":{nonzero},\"measured_freq_hz\":{measured_freq:.2},\"target_freq_hz\":{:.2},\"wav\":\"{}\"}}",
            config.buffer_size,
            frames_per_callback.load(Ordering::Relaxed),
            callbacks.load(Ordering::Relaxed),
            frames_seen.load(Ordering::Relaxed),
            opts.freq,
            opts.wav
        )
    );

    if n == 0 || nonzero == 0 || peak < 1e-4 {
        eprintln!("FAIL: no usable samples came out of the stream");
        std::process::exit(2);
    }
}

fn pick_device(host: &cpal::Host, want: &str) -> Result<cpal::Device, String> {
    let mut names = Vec::new();
    if let Ok(devs) = host.output_devices() {
        for d in devs {
            let name = d.name().unwrap_or_default();
            if name == want {
                return Ok(d);
            }
            names.push(name);
        }
    }
    // fall back to a case-insensitive substring match
    if let Ok(devs) = host.output_devices() {
        for d in devs {
            let name = d.name().unwrap_or_default();
            if name.to_lowercase().contains(&want.to_lowercase()) {
                return Ok(d);
            }
        }
    }
    Err(format!("no output device matching '{want}'. available: {names:?}"))
}

fn main() {
    let opts = match parse_args() {
        Ok(o) => o,
        Err(e) => {
            eprintln!("error: {e}");
            std::process::exit(64);
        }
    };

    if opts.headless {
        match find_headless_conf() {
            Some(p) => {
                std::env::set_var("ALSA_CONFIG_PATH", &p);
                println!("headless alsa conf : {}", p.display());
            }
            None => {
                eprintln!("error: --headless needs alsa/headless-null.conf (set SPICYLAB_ALSA_CONF)");
                std::process::exit(68);
            }
        }
    }

    let host = cpal::default_host();
    println!("cpal host          : {}", host.id().name());

    let mut names = Vec::new();
    match host.output_devices() {
        Ok(devs) => {
            for d in devs {
                match d.name() {
                    Ok(n) => names.push(n),
                    Err(e) => println!("  (device with unreadable name: {e})"),
                }
            }
        }
        Err(e) => println!("error listing output devices: {e}"),
    }
    println!("output devices ({}) :", names.len());
    for (i, n) in names.iter().enumerate() {
        println!("  [{i}] {n}");
    }
    match host.default_output_device() {
        Some(d) => println!("default output     : {}", d.name().unwrap_or_default()),
        None => println!("default output     : <none>"),
    }

    if opts.list {
        return;
    }

    let device = match &opts.device {
        Some(want) => match pick_device(&host, want) {
            Ok(d) => d,
            Err(e) => {
                eprintln!("error: {e}");
                std::process::exit(65);
            }
        },
        None => match host.default_output_device() {
            Some(d) => d,
            None => {
                eprintln!("error: no default output device; pass --device NAME");
                std::process::exit(65);
            }
        },
    };
    let label = device.name().unwrap_or_else(|_| "<unnamed>".into());

    let supported = match device.default_output_config() {
        Ok(c) => c,
        Err(e) => {
            eprintln!("error: device '{label}' has no default output config: {e}");
            std::process::exit(66);
        }
    };
    let format = supported.sample_format();
    let config: StreamConfig = supported.config();
    println!("opened             : {label} ({format:?})");

    match format {
        SampleFormat::F32 => run::<f32>(&device, &config, &opts, &label),
        SampleFormat::I16 => run::<i16>(&device, &config, &opts, &label),
        SampleFormat::U16 => run::<u16>(&device, &config, &opts, &label),
        SampleFormat::I32 => run::<i32>(&device, &config, &opts, &label),
        other => {
            eprintln!("error: unsupported sample format {other:?}");
            std::process::exit(67);
        }
    }
}
