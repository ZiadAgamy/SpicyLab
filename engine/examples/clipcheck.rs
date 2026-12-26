//! Renders clips with an envelope and with a pitch shift, and measures what
//! came out: the level ramp across the clip, the length on the timeline, and the
//! pitch (counted as zero crossings per second).
//!
//! Everything goes through the same mixer the audio callback and the export use,
//! in a throwaway project under /tmp, so a level or a pitch that is right here
//! is right when the song plays and when it is exported.
//!
//! Usage:
//!   cargo run --release --example clipcheck -- /tmp/clip-test test-tone-440.wav

use std::path::PathBuf;

use spicylab_engine::project::{Clip, ClipEnv, MediaAsset, Project, Track};
use spicylab_engine::start;

fn crossings(samples: &[f32]) -> f32 {
    let mut count = 0usize;
    for pair in samples.windows(2) {
        if (pair[0] <= 0.0) != (pair[1] <= 0.0) {
            count += 1;
        }
    }
    // A sine crosses zero twice per cycle.
    count as f32 / 2.0
}

fn rms(samples: &[f32]) -> f32 {
    if samples.is_empty() {
        return 0.0;
    }
    let sum: f32 = samples.iter().map(|value| value * value).sum();
    (sum / samples.len() as f32).sqrt()
}

/// The left channel between two times, in seconds.
fn window(samples: &[f32], rate: usize, from: f32, to: f32) -> Vec<f32> {
    let frames = samples.len() / 2;
    let start = ((from * rate as f32) as usize).min(frames);
    let end = ((to * rate as f32) as usize).min(frames);
    (start..end).map(|index| samples[index * 2]).collect()
}

/// The pitch of the left channel over a stretch of time, in Hz: the crossings
/// per second, so a window that is not exactly one second still reads true.
fn hz(samples: &[f32], rate: usize, from: f32, to: f32) -> f32 {
    let span = (to - from).max(0.001);
    crossings(&window(samples, rate, from, to)) / span
}

fn build(sound: &str, env: Option<ClipEnv>, pitch: f32, pitch_mode: &str, tag: &str) -> Project {
    let media = MediaAsset {
        // A fresh id per case, so the engine loads this case's audio and
        // never reuses the buffer it cached for an earlier one.
        id: format!("m-{tag}"),
        name: "tone".to_string(),
        path: sound.to_string(),
        relative_path: String::new(),
        sha256: String::new(),
        byte_size: 0,
        source_rate: 44_100,
        duration_sec: 2.0,
        peaks: Vec::new(),
        missing: false,
        changed: false,
    };
    let track = Track {
        id: "t1".to_string(),
        name: "Clip".to_string(),
        kind: "audio".to_string(),
        ..Track::default()
    };
    let clip = Clip {
        id: "c1".to_string(),
        track_id: "t1".to_string(),
        media_id: format!("m-{tag}"),
        name: "tone".to_string(),
        start_beat: 0.0,
        source_offset_sec: 0.0,
        duration_sec: 2.0,
        gain: 1.0,
        kind: "audio".to_string(),
        length_beats: 4.0,
        notes: Vec::new(),
        env,
        pitch,
        pitch_mode: pitch_mode.to_string(),
        ..Clip::default()
    };
    Project {
        name: "clip".to_string(),
        tempo: 120.0,
        tracks: vec![track],
        clips: vec![clip],
        media: vec![media],
        master_gain: 1.0,
        master_fx: Vec::new(),
        ..Project::default()
    }
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let dir = PathBuf::from(args.first().cloned().unwrap_or_else(|| "/tmp/clip-test".into()));
    std::fs::create_dir_all(&dir).expect("create test dir");
    // A steady 440 Hz sine of our own, so a measured frequency is the clip's
    // and not the test file's own shape.
    let sound = dir.join("tone-440.wav").display().to_string();
    let rate = 44_100u32;
    let tone: Vec<f32> = (0..rate as usize * 2)
        .map(|index| (index as f32 * 440.0 * std::f32::consts::TAU / rate as f32).sin() * 0.25)
        .collect();
    if !std::path::Path::new(&sound).exists() {
        spicylab_engine::project::write_wav_f32(std::path::Path::new(&sound), rate, &tone)
            .expect("write the test tone");
    }
    let _ = args.get(1);
    let project_path = dir.join("clip.spicy");
    if !project_path.exists() {
        let empty = Project {
            name: "clip".to_string(),
            tempo: 120.0,
            ..Project::default()
        };
        std::fs::write(
            &project_path,
            serde_json::to_string_pretty(&empty).expect("serialise"),
        )
        .expect("write empty project");
    }

    let engine = match start() {
        Ok(engine) => engine,
        Err(error) => {
            eprintln!("cannot start the engine: {error}");
            std::process::exit(1);
        }
    };
    if let Err(error) = engine.open_project(&project_path.to_string_lossy()) {
        eprintln!("cannot open the test project: {error}");
        std::process::exit(1);
    }

    let mut failures = 0;

    // -- the flat clip is the reference every level is measured against ------
    let flat = build(&sound, None, 0.0, "keep", "flat");
    if let Err(error) = engine.set_project(flat.clone()) {
        eprintln!("cannot set the project: {error}");
        std::process::exit(1);
    }
    // Four beats at 120 bpm is two seconds: exactly the source, untouched.
    let plain = match engine.render(&flat, 4.0) {
        Ok(rendered) => rendered,
        Err(error) => {
            eprintln!("cannot render: {error}");
            std::process::exit(1);
        }
    };
    let rate = plain.sample_rate as usize;
    let plain_rms = rms(&window(&plain.samples, rate, 0.2, 1.8));
    println!(
        "flat      rms {plain_rms:.4} over the clip · {:.0} Hz at 0.2-0.8 · {:.0} Hz at 1.0-1.9",
        hz(&plain.samples, rate, 0.2, 0.8),
        hz(&plain.samples, rate, 1.0, 1.9)
    );

    // -- the envelope --------------------------------------------------------
    let env = ClipEnv {
        attack_ms: 500.0,
        decay_ms: 250.0,
        sustain: 0.5,
        release_ms: 500.0,
    };
    let project = build(&sound, Some(env), 0.0, "keep", "env");
    if let Err(error) = engine.set_project(project.clone()) {
        eprintln!("cannot set the project: {error}");
        std::process::exit(1);
    }
    let rendered = match engine.render(&project, 4.0) {
        Ok(rendered) => rendered,
        Err(error) => {
            eprintln!("cannot render: {error}");
            std::process::exit(1);
        }
    };
    let rate = rendered.sample_rate as usize;
    let at_start = rms(&window(&rendered.samples, rate, 0.0, 0.1)) / plain_rms.max(1e-6);
    let at_top = rms(&window(&rendered.samples, rate, 0.45, 0.5)) / plain_rms.max(1e-6);
    let at_sustain = rms(&window(&rendered.samples, rate, 1.1, 1.4)) / plain_rms.max(1e-6);
    let at_end = rms(&window(&rendered.samples, rate, 1.95, 2.0)) / plain_rms.max(1e-6);
    println!(
        "envelope  start {at_start:.2}x · top {at_top:.2}x · sustain {at_sustain:.2}x · end {at_end:.2}x"
    );
    let ok = at_start < 0.35 && at_top > 0.85 && (at_sustain - 0.5).abs() < 0.12 && at_end < 0.35;
    if !ok {
        println!("  FAIL: expected a quiet start, a full top, a 0.5 sustain and a quiet end");
        failures += 1;
    }

    // -- pitch ---------------------------------------------------------------
    for (mode, expected_hz, expected_seconds) in
        [("keep", 880.0f32, 2.0f32), ("length", 880.0f32, 1.0f32)]
    {
        let project = build(&sound, None, 12.0, mode, mode);
        if let Err(error) = engine.set_project(project.clone()) {
            eprintln!("cannot set the project: {error}");
            std::process::exit(1);
        }
        let rendered = match engine.render(&project, 4.0) {
            Ok(rendered) => rendered,
            Err(error) => {
                eprintln!("cannot render: {error}");
                std::process::exit(1);
            }
        };
        let rate = rendered.sample_rate as usize;
        // Where the clip actually stops making sound.
        let frames = rendered.samples.len() / 2;
        let mut last = 0usize;
        for index in 0..frames {
            if rendered.samples[index * 2].abs() > 1e-4 {
                last = index;
            }
        }
        let seconds = last as f32 / rate as f32;
        let measured = if expected_seconds > 1.5 {
            hz(&rendered.samples, rate, 0.6, 1.6)
        } else {
            hz(&rendered.samples, rate, 0.2, 0.9)
        };
        println!(
            "pitch +12 {mode:6} length {seconds:.2}s · pitch {measured:.0} Hz (expected {expected_hz:.0} Hz, {expected_seconds:.2}s)"
        );
        if (measured - expected_hz).abs() > 25.0 || (seconds - expected_seconds).abs() > 0.12 {
            println!("  FAIL: expected {expected_hz:.0} Hz over {expected_seconds:.2}s");
            failures += 1;
        }
    }

    if failures > 0 {
        println!("{failures} check(s) failed");
        std::process::exit(1);
    }
    println!("all checks passed");
}
