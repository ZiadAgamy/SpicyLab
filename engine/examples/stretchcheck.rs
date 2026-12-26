//! Renders a clip at double length in both stretch modes and measures what came
//! out: the length, and the pitch (counted as zero crossings per second).
//!
//! The pitch-keeping mode must leave the tone at its own frequency; the resample
//! mode must halve it. Both are rendered through the same mixer the app plays
//! through, in a throwaway project under /tmp.
//!
//! Usage:
//!   cargo run --release --example stretchcheck -- /tmp/stretch-test sound.wav

use std::path::PathBuf;

use spicylab_engine::project::{Clip, MediaAsset, Project, Track};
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

fn build(sound: &str, mode: &str) -> Project {
    let media = MediaAsset {
        id: "m1".to_string(),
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
        name: "Stretched".to_string(),
        kind: "audio".to_string(),
        ..Track::default()
    };
    let mut clip = Clip {
        id: "c1".to_string(),
        track_id: "t1".to_string(),
        media_id: "m1".to_string(),
        name: "tone".to_string(),
        start_beat: 0.0,
        source_offset_sec: 0.0,
        duration_sec: 2.0,
        gain: 1.0,
        kind: "audio".to_string(),
        length_beats: 8.0,
        notes: Vec::new(),
        stretch: 1.0,
        mode: "stretch".to_string(),
        follow_tempo: false,
        source_tempo: 0.0,
        ..Clip::default()
    };
    clip.stretch = 2.0;
    clip.mode = mode.to_string();
    Project {
        name: "stretch".to_string(),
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
    let dir = PathBuf::from(args.first().cloned().unwrap_or_else(|| "/tmp/stretch-test".into()));
    let sound = args
        .get(1)
        .cloned()
        .unwrap_or_else(|| "test-tone-440.wav".to_string());
    std::fs::create_dir_all(&dir).expect("create test dir");
    let project_path = dir.join("stretch.spicy");
    if !project_path.exists() {
        let empty = Project {
            name: "stretch".to_string(),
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
    for (mode, expected_hz) in [("stretch", 440.0f32), ("resample", 220.0f32)] {
        let project = build(&sound, mode);
        if let Err(error) = engine.set_project(project.clone()) {
            eprintln!("cannot set the project: {error}");
            std::process::exit(1);
        }
        // Eight beats at 120 bpm is four seconds: two seconds of source doubled.
        let rendered = match engine.render(&project, 8.0) {
            Ok(rendered) => rendered,
            Err(error) => {
                eprintln!("cannot render: {error}");
                std::process::exit(1);
            }
        };
        let rate = rendered.sample_rate as usize;
        let frames = rendered.samples.len() / 2;
        let seconds = frames as f32 / rate as f32;
        // Measure the middle second, away from the fade in and out.
        let start = (rate).min(frames);
        let end = (rate * 2).min(frames);
        let left: Vec<f32> = (start..end)
            .map(|index| rendered.samples[index * 2])
            .collect();
        let hz = crossings(&left);
        println!(
            "{mode:8} length {seconds:.2}s · pitch {hz:.0} Hz (expected {expected_hz:.0})"
        );
        let out = dir.join(format!("stretch-{mode}.wav"));
        let _ = spicylab_engine::project::write_wav_f32(&out, rendered.sample_rate, &rendered.samples);
        if (hz - expected_hz).abs() > expected_hz * 0.08 {
            failures += 1;
            println!("  the pitch is off for {mode}");
        }
        if (seconds - 4.0).abs() > 0.3 {
            failures += 1;
            println!("  the length is off for {mode}: {seconds:.2}s");
        }
    }
    if failures > 0 {
        eprintln!("{failures} stretch check(s) failed");
        std::process::exit(1);
    }
    println!("both stretch modes behave");
}
