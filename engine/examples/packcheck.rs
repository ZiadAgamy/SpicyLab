//! Packs a project with its sample into one file, opens it back, and checks
//! that the audio that comes out is the same audio that went in.
//!
//! Usage:
//!   cargo run --release --example packcheck -- /tmp/pack-test sound.wav

use std::path::PathBuf;

use spicylab_engine::project::{Clip, MediaAsset, Project, Track};
use spicylab_engine::{pack, start};

fn rms(samples: &[f32]) -> f32 {
    if samples.is_empty() {
        return 0.0;
    }
    (samples.iter().map(|s| s * s).sum::<f32>() / samples.len() as f32).sqrt()
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let dir = PathBuf::from(args.first().cloned().unwrap_or_else(|| "/tmp/pack-test".into()));
    let sound = args
        .get(1)
        .cloned()
        .unwrap_or_else(|| "test-tone-440.wav".to_string());
    std::fs::create_dir_all(&dir).expect("create test dir");
    let working = dir.join("working.spicy");
    if !working.exists() {
        let empty = Project {
            name: "pack".to_string(),
            tempo: 120.0,
            ..Project::default()
        };
        std::fs::write(
            &working,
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
    if let Err(error) = engine.open_project(&working.to_string_lossy()) {
        eprintln!("cannot open the working project: {error}");
        std::process::exit(1);
    }

    let project = Project {
        name: "pack".to_string(),
        tempo: 120.0,
        tracks: vec![Track {
            id: "t1".to_string(),
            name: "One".to_string(),
            kind: "audio".to_string(),
            ..Track::default()
        }],
        clips: vec![Clip {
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
            stretch: 1.0,
            mode: "stretch".to_string(),
            follow_tempo: false,
            source_tempo: 0.0,
            ..Clip::default()
        }],
        media: vec![MediaAsset {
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
        }],
        master_gain: 1.0,
        master_fx: Vec::new(),
        ..Project::default()
    };
    if let Err(error) = engine.set_project(project.clone()) {
        eprintln!("cannot set the project: {error}");
        std::process::exit(1);
    }
    let before = match engine.render(&project, 4.0) {
        Ok(rendered) => rendered,
        Err(error) => {
            eprintln!("cannot render: {error}");
            std::process::exit(1);
        }
    };

    let packed = dir.join("song.spicy");
    if let Err(error) = engine.save_packed(&packed.to_string_lossy(), project.clone()) {
        eprintln!("cannot pack: {error}");
        std::process::exit(1);
    }
    let size = std::fs::metadata(&packed).map(|meta| meta.len()).unwrap_or(0);
    println!("packed {} bytes into {}", size, packed.display());

    let (restored, contents) = match pack::read(&packed) {
        Ok(read) => read,
        Err(error) => {
            eprintln!("cannot read the packed file: {error}");
            std::process::exit(1);
        }
    };
    println!(
        "unpacked: {} sample(s), {} clip(s), {} track(s)",
        contents.len(),
        restored.clips.len(),
        restored.tracks.len()
    );

    // Open the packed file as a project and render it again.
    if let Err(error) = engine.open_project(&packed.to_string_lossy()) {
        eprintln!("cannot open the packed project: {error}");
        std::process::exit(1);
    }
    let after = match engine.render(&restored, 4.0) {
        Ok(rendered) => rendered,
        Err(error) => {
            eprintln!("cannot render the packed project: {error}");
            std::process::exit(1);
        }
    };
    let a = rms(&before.samples);
    let b = rms(&after.samples);
    println!("rms before {a:.4} · after {b:.4}");
    if (a - b).abs() > 0.001 || contents.is_empty() {
        eprintln!("the packed copy does not sound the same");
        std::process::exit(1);
    }
    println!("the single-file copy sounds identical");
}
