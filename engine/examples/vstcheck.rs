//! Loads real VST3 plugins onto channels of a throwaway project and measures
//! what comes out of the same mixer the app plays through.
//!
//! Four things are checked, each with a real plugin file on this machine:
//!   1. an effect on a channel changes the sound of that channel
//!   2. an instrument plugin makes sound from the notes, with the built-in
//!      synth silenced, so the audio can only have come from the plugin
//!   3. an effect on the master bus changes the whole mix
//!   4. a bypassed plugin leaves the mix alone
//!
//! Usage:
//!   cargo run --release --example vstcheck -- /tmp/vst-test \
//!     "$HOME/.vst3/Surge XT Effects.vst3" "$HOME/.vst3/ChowKick.vst3"

use std::path::PathBuf;

use spicylab_engine::project::{
    Clip, Note, Project, Synth, Track, VstRef, write_wav_f32,
};
use spicylab_engine::start;

fn rms(samples: &[f32]) -> f32 {
    if samples.is_empty() {
        return 0.0;
    }
    (samples.iter().map(|s| s * s).sum::<f32>() / samples.len() as f32).sqrt()
}

fn peak(samples: &[f32]) -> f32 {
    samples.iter().fold(0.0f32, |acc, s| acc.max(s.abs()))
}

fn vst_ref(path: &str, instrument: bool, enabled: bool) -> VstRef {
    let name = PathBuf::from(path)
        .file_stem()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| "plugin".to_string());
    VstRef {
        path: path.to_string(),
        name,
        uid: String::new(),
        instrument,
        enabled,
        params: Default::default(),
        state: String::new(),
    }
}

/// A project with one instrument track holding a held note, so there is always
/// a signal to hear a plugin's effect on.
fn base_project() -> Project {
    let mut synth = Synth::default();
    synth.wave = "saw".to_string();
    synth.gain = 0.6;
    synth.attack_ms = 5.0;
    synth.release_ms = 40.0;
    let track = Track {
        id: "t1".to_string(),
        name: "Synth".to_string(),
        kind: "instrument".to_string(),
        synth,
        ..Track::default()
    };
    let clip = Clip {
        id: "c1".to_string(),
        track_id: "t1".to_string(),
        media_id: String::new(),
        name: "notes".to_string(),
        start_beat: 0.0,
        source_offset_sec: 0.0,
        duration_sec: 0.0,
        gain: 1.0,
        kind: "midi".to_string(),
        length_beats: 8.0,
        notes: vec![Note {
            id: "n1".to_string(),
            pitch: 57,
            start: 0.0,
            length: 4.0,
            velocity: 0.9,
        }],
        stretch: 1.0,
        mode: "stretch".to_string(),
        follow_tempo: false,
        source_tempo: 0.0,
        ..Clip::default()
    };
    Project {
        name: "vstcheck".to_string(),
        tempo: 120.0,
        tracks: vec![track],
        clips: vec![clip],
        media: Vec::new(),
        master_gain: 1.0,
        master_fx: Vec::new(),
        master_vst: None,
        ..Project::default()
    }
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let dir = PathBuf::from(args.first().cloned().unwrap_or_else(|| "/tmp/vst-test".into()));
    let effect = args.get(1).cloned().unwrap_or_else(|| {
        format!(
            "{}/.vst3/Surge XT Effects.vst3",
            std::env::var("HOME").unwrap_or_default()
        )
    });
    let instrument = args.get(2).cloned().unwrap_or_else(|| {
        format!(
            "{}/.vst3/ChowKick.vst3",
            std::env::var("HOME").unwrap_or_default()
        )
    });
    std::fs::create_dir_all(&dir).expect("create test dir");
    let project_path = dir.join("vst.spicy");
    if !project_path.exists() {
        let empty = Project {
            name: "vst".to_string(),
            tempo: 120.0,
            ..Project::default()
        };
        std::fs::write(&project_path, serde_json::to_string_pretty(&empty).unwrap())
            .expect("seed project");
    }

    let handle = start().expect("engine");
    // everything this check does stays inside the throwaway project
    handle
        .open_project(&project_path.to_string_lossy())
        .expect("open throwaway project");
    handle.set_project(Project {
        name: "vst".to_string(),
        tempo: 120.0,
        ..Project::default()
    }).expect("open test project");
    println!("engine up · {} Hz", handle.status().sample_rate);

    let mut failures = 0;

    // 1. dry mix, no plugin anywhere
    let dry = handle.render(&base_project(), 4.0).expect("render dry");
    println!("dry             rms {:.4}  peak {:.4}", rms(&dry.samples), peak(&dry.samples));
    let _ = write_wav_f32(&dir.join("dry.wav"), dry.sample_rate, &dry.samples);

    // 2. effect on the channel
    let mut with_fx = base_project();
    with_fx.tracks[0].vst = Some(vst_ref(&effect, false, true));
    let wet = handle.render(&with_fx, 4.0).expect("render effect");
    let wet_rms = rms(&wet.samples);
    println!("channel effect  rms {:.4}  peak {:.4}", wet_rms, peak(&wet.samples));
    let _ = write_wav_f32(&dir.join("channel-effect.wav"), wet.sample_rate, &wet.samples);
    if (wet_rms - rms(&dry.samples)).abs() < 1e-4 {
        println!("  FAIL: the channel effect changed nothing");
        failures += 1;
    } else {
        println!("  ok: the effect changed the channel");
    }

    // 3. bypassed effect leaves it alone
    let mut bypassed = base_project();
    bypassed.tracks[0].vst = Some(vst_ref(&effect, false, false));
    let off = handle.render(&bypassed, 4.0).expect("render bypassed");
    let off_rms = rms(&off.samples);
    println!("bypassed effect rms {:.4}", off_rms);
    if (off_rms - rms(&dry.samples)).abs() > 1e-3 {
        println!("  FAIL: a bypassed effect still changed the mix");
        failures += 1;
    } else {
        println!("  ok: bypass leaves the mix as it was");
    }

    // 4. instrument plugin, built-in synth silenced
    let mut synth_off = base_project();
    synth_off.tracks[0].synth.gain = 0.0;
    let silent = handle.render(&synth_off, 4.0).expect("render silent synth");
    println!("synth off       rms {:.4}", rms(&silent.samples));
    let mut with_inst = base_project();
    with_inst.tracks[0].synth.gain = 0.0;
    with_inst.tracks[0].vst = Some(vst_ref(&instrument, true, true));
    let played = handle.render(&with_inst, 4.0).expect("render instrument");
    let played_rms = rms(&played.samples);
    println!("instrument      rms {:.4}  peak {:.4}", played_rms, peak(&played.samples));
    let _ = write_wav_f32(&dir.join("instrument.wav"), played.sample_rate, &played.samples);
    if played_rms < 1e-3 {
        println!("  FAIL: the instrument plugin made no sound");
        failures += 1;
    } else {
        println!("  ok: the instrument plugin played the notes");
    }

    // 5. effect on the master bus
    let mut master = base_project();
    master.master_vst = Some(vst_ref(&effect, false, true));
    let mixed = handle.render(&master, 4.0).expect("render master");
    let mixed_rms = rms(&mixed.samples);
    println!("master effect   rms {:.4}  peak {:.4}", mixed_rms, peak(&mixed.samples));
    let _ = write_wav_f32(&dir.join("master-effect.wav"), mixed.sample_rate, &mixed.samples);
    if (mixed_rms - rms(&dry.samples)).abs() < 1e-4 {
        println!("  FAIL: the master effect changed nothing");
        failures += 1;
    } else {
        println!("  ok: the master effect changed the mix");
    }

    // 6. the project file carries the plugin, and reloading brings it back
    let saved = handle.set_project(with_fx.clone()).expect("save with plugin");
    let stored = saved.tracks[0].vst.clone().expect("plugin stored");
    println!(
        "stored in file  {} · {} param values · state {} bytes",
        stored.name,
        stored.params.len(),
        stored.state.len() / 2
    );
    let reread = std::fs::read_to_string(&project_path).expect("read project");
    if !reread.contains("Surge") && !reread.contains("ChowKick") {
        println!("  FAIL: the project file does not name the plugin");
        failures += 1;
    }
    if stored.state.is_empty() {
        println!("  FAIL: no plugin state was stored");
        failures += 1;
    } else {
        println!("  ok: the plugin and its state are in the project file");
    }

    // leave the test project clean
    handle.set_project(Project {
        name: "vst".to_string(),
        tempo: 120.0,
        ..Project::default()
    }).expect("clean test project");

    println!("\n{} failure(s)", failures);
    std::process::exit(if failures == 0 { 0 } else { 1 });
}
