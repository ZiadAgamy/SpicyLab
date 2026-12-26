//! Renders a project with a volume automation curve and measures whether the
//! audio actually follows it.
//!
//! This goes through the same mixer the audio callback uses, so a level that
//! drops here is a level that drops when the song plays or is exported.
//!
//! Usage:
//!   cargo run --release --example autocheck -- /path/to/project-dir /path/to/sound.wav

use std::path::PathBuf;

use spicylab_engine::project::{
    AutomationLane, AutomationPoint, Clip, MediaAsset, Project, Track,
};
use spicylab_engine::start;

fn rms(samples: &[f32]) -> f32 {
    if samples.is_empty() {
        return 0.0;
    }
    (samples.iter().map(|s| s * s).sum::<f32>() / samples.len() as f32).sqrt()
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let dir = PathBuf::from(args.first().cloned().unwrap_or_else(|| "/tmp/auto-test".into()));
    let sound = args
        .get(1)
        .cloned()
        .unwrap_or_else(|| "test-tone-440.wav".to_string());
    std::fs::create_dir_all(&dir).expect("create test dir");
    let project_path = dir.join("auto.spicy");

    // A tiny empty project first, so the engine writes there and never near the
    // user's own song.
    if !project_path.exists() {
        let empty = Project {
            name: "auto".to_string(),
            tempo: 120.0,
            ..Project::default()
        };
        let json = serde_json::to_string_pretty(&empty).expect("serialise");
        std::fs::write(&project_path, json).expect("write empty project");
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

    let media = MediaAsset {
        id: "m1".to_string(),
        name: "tone".to_string(),
        path: sound.clone(),
        relative_path: String::new(),
        sha256: String::new(),
        byte_size: 0,
        source_rate: 44_100,
        duration_sec: 2.0,
        peaks: Vec::new(),
        missing: false,
        changed: false,
    };
    let mut track = Track {
        id: "t1".to_string(),
        name: "Automated".to_string(),
        kind: "audio".to_string(),
        ..Track::default()
    };
    track.automation = vec![AutomationLane {
        param: "gain".to_string(),
        points: vec![
            AutomationPoint {
                beat: 0.0,
                value: 1.0,
            },
            AutomationPoint {
                beat: 4.0,
                value: 0.1,
            },
        ],
    }];
    let clip = Clip {
        id: "c1".to_string(),
        track_id: "t1".to_string(),
        media_id: "m1".to_string(),
        name: "tone".to_string(),
        start_beat: 0.0,
        source_offset_sec: 0.0,
        duration_sec: 2.0,
        gain: 1.0,
        kind: "audio".to_string(),
        length_beats: 4.0,
        notes: Vec::new(),
        ..Clip::default()
    };
    let project = Project {
        name: "auto".to_string(),
        tempo: 120.0,
        tracks: vec![track],
        clips: vec![clip],
        media: vec![media],
        master_gain: 1.0,
        master_fx: Vec::new(),
        ..Project::default()
    };

    if let Err(error) = engine.set_project(project.clone()) {
        eprintln!("cannot set the test project: {error}");
        std::process::exit(1);
    }
    let rendered = match engine.render(&project, 4.0) {
        Ok(rendered) => rendered,
        Err(error) => {
            eprintln!("cannot render: {error}");
            std::process::exit(1);
        }
    };

    // The curve runs from unity at beat 0 to a tenth at beat 4, so the start of
    // the clip must be much louder than its end.
    let rate = rendered.sample_rate as usize;
    let frames = rendered.samples.len() / 2;
    let left: Vec<f32> = (0..frames).map(|index| rendered.samples[index * 2]).collect();
    let quarter = (rate / 2).min(frames);
    let start = rms(&left[..quarter.min(frames)]);
    let end_start = frames.saturating_sub(quarter);
    let end = rms(&left[end_start..]);
    let ratio = if end > 1e-6 { start / end } else { f32::INFINITY };
    println!(
        "automation: start rms {start:.4} · end rms {end:.4} · ratio {ratio:.1}x (expected about 10x)"
    );

    let out = dir.join("auto-render.wav");
    if let Err(error) = spicylab_engine::project::write_wav_f32(&out, rendered.sample_rate, &rendered.samples)
    {
        eprintln!("cannot write {}: {error}", out.display());
        std::process::exit(1);
    }
    println!("wrote {}", out.display());

    if !(ratio > 4.0 && ratio < 25.0) {
        eprintln!("the curve was not followed: ratio {ratio:.1}x is outside the expected range");
        std::process::exit(1);
    }
    println!("the volume curve was followed");
}
