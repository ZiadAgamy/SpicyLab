//! Renders one note through each of SpicyLab's own instruments and measures
//! what came out, so the four are proven to be four and not one sound wearing
//! four names.
//!
//! The settings here mirror `src/lib/devices.ts`; if a device is retuned there,
//! this check is what tells you whether it still sounds like itself.
//!
//! Usage:
//!   cargo run --release --example devicecheck -- /tmp/device-test

use std::path::PathBuf;

use spicylab_engine::project::{Clip, Note, Project, Synth, Track};
use spicylab_engine::start;

fn rms(samples: &[f32]) -> f32 {
    if samples.is_empty() {
        return 0.0;
    }
    let sum: f32 = samples.iter().map(|value| value * value).sum();
    (sum / samples.len() as f32).sqrt()
}

/// Crossings per second over the window: a cheap stand-in for brightness.
fn crossings(samples: &[f32], rate: usize) -> f32 {
    let mut count = 0usize;
    for pair in samples.windows(2) {
        if (pair[0] <= 0.0) != (pair[1] <= 0.0) {
            count += 1;
        }
    }
    count as f32 / 2.0 / (samples.len() as f32 / rate as f32).max(0.001)
}

fn synth_of(
    wave: &str,
    attack: f32,
    decay: f32,
    sustain: f32,
    release: f32,
    gain: f32,
    octave: i32,
    detune: f32,
    sub: f32,
    noise: f32,
    cutoff: f32,
    cutoff_env: f32,
) -> Synth {
    Synth {
        wave: wave.to_string(),
        attack_ms: attack,
        decay_ms: decay,
        sustain,
        release_ms: release,
        gain,
        octave,
        detune_cents: detune,
        sub,
        noise,
        cutoff_hz: cutoff,
        cutoff_env,
    }
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let dir = PathBuf::from(args.first().cloned().unwrap_or_else(|| "/tmp/device-test".into()));
    std::fs::create_dir_all(&dir).expect("create test dir");
    let project_path = dir.join("device.spicy");
    if !project_path.exists() {
        let empty = Project {
            name: "device".to_string(),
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

    let devices = [
        (
            "Pepper Keys",
            synth_of("saw", 8.0, 260.0, 0.62, 320.0, 0.62, 0, 9.0, 0.18, 0.0, 3400.0, 0.35),
        ),
        (
            "Chili Bass",
            synth_of("saw", 3.0, 190.0, 0.55, 120.0, 0.72, -1, 0.0, 0.55, 0.0, 760.0, 0.65),
        ),
        (
            "Glass Bell",
            synth_of("sine", 2.0, 900.0, 0.12, 900.0, 0.55, 1, 14.0, 0.0, 0.05, 7200.0, 0.2),
        ),
        (
            "Dust Pad",
            synth_of("square", 620.0, 1200.0, 0.78, 1400.0, 0.42, 0, 16.0, 0.1, 0.12, 1500.0, 0.45),
        ),
    ];

    let mut seen: Vec<(String, f32, f32)> = Vec::new();
    for (name, synth) in devices {
        let track = Track {
            id: "t1".to_string(),
            name: name.to_string(),
            kind: "instrument".to_string(),
            synth,
            ..Track::default()
        };
        let clip = Clip {
            id: "c1".to_string(),
            track_id: "t1".to_string(),
            media_id: String::new(),
            name: "note".to_string(),
            start_beat: 0.0,
            source_offset_sec: 0.0,
            duration_sec: 0.0,
            gain: 1.0,
            kind: "midi".to_string(),
            length_beats: 4.0,
            notes: vec![Note {
                id: "n1".to_string(),
                pitch: 60,
                start: 0.0,
                length: 3.0,
                velocity: 0.9,
            }],
            ..Clip::default()
        };
        let project = Project {
            name: name.to_string(),
            tempo: 120.0,
            tracks: vec![track],
            clips: vec![clip],
            media: Vec::new(),
            master_gain: 1.0,
            master_fx: Vec::new(),
            ..Project::default()
        };
        if let Err(error) = engine.set_project(project.clone()) {
            eprintln!("cannot set the project: {error}");
            std::process::exit(1);
        }
        // Four beats at 120 bpm is two seconds; measure the first second, while
        // the note is held.
        let rendered = match engine.render(&project, 4.0) {
            Ok(rendered) => rendered,
            Err(error) => {
                eprintln!("cannot render: {error}");
                std::process::exit(1);
            }
        };
        let rate = rendered.sample_rate as usize;
        let frames = rendered.samples.len() / 2;
        let end = (rate).min(frames);
        let left: Vec<f32> = (0..end).map(|index| rendered.samples[index * 2]).collect();
        let level = rms(&left);
        let bright = crossings(&left, rate);
        println!("{name:12} rms {level:.4} · {bright:.0} crossings/s");
        seen.push((name.to_string(), level, bright));
    }

    // Every device has to make a sound, and no two may measure the same.
    let mut failures = 0;
    for (name, level, _) in &seen {
        if *level < 0.01 {
            println!("  FAIL: {name} made no sound");
            failures += 1;
        }
    }
    for first in 0..seen.len() {
        for second in first + 1..seen.len() {
            let (a, b) = (&seen[first], &seen[second]);
            let same_level = (a.1 - b.1).abs() < 0.0005;
            let same_bright = (a.2 - b.2).abs() < 2.0;
            if same_level && same_bright {
                println!("  FAIL: {} and {} measure the same", a.0, b.0);
                failures += 1;
            }
        }
    }

    if failures > 0 {
        println!("{failures} check(s) failed");
        std::process::exit(1);
    }
    println!("all four instruments sound, and none measures the same");
}
