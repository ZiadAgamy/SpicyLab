//! Sends a note to a VST instrument on a track the way the app's keyboard
//! does, with the real audio callback running, and reads the meters back.

use std::path::PathBuf;
use std::time::Duration;

use spicylab_engine::project::{Project, Track, VstRef};
use spicylab_engine::start;

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let home = std::env::var("HOME").unwrap_or_default();
    let path = args
        .first()
        .cloned()
        .unwrap_or_else(|| format!("{home}/.vst3/ChowKick.vst3"));
    let dir = PathBuf::from("/tmp/vst-note");
    std::fs::create_dir_all(&dir).expect("dir");
    let project_path = dir.join("note.spicy");
    if !project_path.exists() {
        std::fs::write(
            &project_path,
            serde_json::to_string_pretty(&Project {
                name: "note".to_string(),
                tempo: 120.0,
                ..Project::default()
            })
            .unwrap(),
        )
        .expect("seed");
    }

    // Optional second argument: a project file whose VST ref is used as-is,
    // so the app's own saved plugin state can be tested.
    let from_project = args.get(1).cloned();
    let handle = start().expect("engine");
    handle
        .open_project(&project_path.to_string_lossy())
        .expect("open");

    let saved = from_project.as_ref().and_then(|path| {
        let text = std::fs::read_to_string(path).ok()?;
        let project: Project = serde_json::from_str(&text).ok()?;
        project.tracks.into_iter().find_map(|track| track.vst)
    });
    println!("reusing saved ref: {}", saved.is_some());
    let track = Track {
        id: "t1".to_string(),
        name: "Plugin".to_string(),
        kind: "instrument".to_string(),
        vst: Some(saved.unwrap_or(VstRef {
            path: path.clone(),
            name: "plugin".to_string(),
            uid: String::new(),
            instrument: true,
            enabled: true,
            params: Default::default(),
            state: String::new(),
        })),
        ..Track::default()
    };
    handle
        .set_project(Project {
            name: "note".to_string(),
            tempo: 120.0,
            tracks: vec![track],
            ..Project::default()
        })
        .expect("set");
    std::thread::sleep(Duration::from_millis(400));

    println!("loaded: {:?}", handle.vst_info("t1").map(|i| i.name));

    let mut best_track = -120.0f32;
    let mut best_master = -120.0f32;
    for round in 0..6 {
        handle.note_on("t1", 36);
        for _ in 0..8 {
            std::thread::sleep(Duration::from_millis(25));
            let state = handle.mixer_state();
            best_master = best_master.max(state.master_peak_db);
            for level in &state.tracks {
                if level.id == "t1" {
                    best_track = best_track.max(level.peak_db);
                }
            }
        }
        handle.note_off("t1", 36);
        std::thread::sleep(Duration::from_millis(150));
        println!("round {round}: track peak {best_track:.1} dB · master {best_master:.1} dB");
    }

    handle
        .set_project(Project {
            name: "note".to_string(),
            tempo: 120.0,
            ..Project::default()
        })
        .expect("clean");
    if best_master > -60.0 {
        println!("PASS: the plugin made sound from a keyboard note");
    } else {
        println!("FAIL: nothing came out of the plugin");
    }
}
