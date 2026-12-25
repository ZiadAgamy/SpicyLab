// SpicyLab desktop shell: Tauri window around the real audio engine.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use spicylab_engine::project::{Clip, MediaAsset, Project, Track};
use spicylab_engine::{EngineHandle, EngineStatus, MixerState, TransportState};
use tauri::State;

struct AppState {
    engine: Option<EngineHandle>,
    error: Option<String>,
}

impl AppState {
    fn engine(&self) -> Result<&EngineHandle, String> {
        match (&self.engine, &self.error) {
            (Some(engine), _) => Ok(engine),
            (None, Some(error)) => Err(error.clone()),
            (None, None) => Err("engine not started".to_string()),
        }
    }
}

#[tauri::command]
fn engine_status(state: State<'_, AppState>) -> Result<EngineStatus, String> {
    state.engine().map(|engine| engine.status())
}

#[tauri::command]
fn transport_state(state: State<'_, AppState>) -> Result<TransportState, String> {
    state.engine().map(|engine| engine.state())
}

#[tauri::command]
fn transport_play(state: State<'_, AppState>) -> Result<TransportState, String> {
    let engine = state.engine()?;
    engine.play();
    Ok(engine.state())
}

#[tauri::command]
fn transport_stop(state: State<'_, AppState>) -> Result<TransportState, String> {
    let engine = state.engine()?;
    engine.stop();
    Ok(engine.state())
}

#[tauri::command]
fn seek(beats: f64, state: State<'_, AppState>) -> Result<TransportState, String> {
    let engine = state.engine()?;
    engine.set_playhead(beats);
    Ok(engine.state())
}

#[tauri::command]
fn set_tempo(bpm: f64, state: State<'_, AppState>) -> Result<TransportState, String> {
    let engine = state.engine()?;
    engine.set_tempo(bpm);
    Ok(engine.state())
}

#[tauri::command]
fn set_test_tone(on: bool, state: State<'_, AppState>) -> Result<TransportState, String> {
    let engine = state.engine()?;
    engine.set_test_tone(on);
    Ok(engine.state())
}

#[tauri::command]
fn mixer_state(state: State<'_, AppState>) -> Result<MixerState, String> {
    state.engine().map(|engine| engine.mixer_state())
}

#[tauri::command]
fn note_on(track_id: String, note: u8, state: State<'_, AppState>) -> Result<(), String> {
    state.engine()?.note_on(&track_id, note);
    Ok(())
}

#[tauri::command]
fn note_off(track_id: String, note: u8, state: State<'_, AppState>) -> Result<(), String> {
    state.engine()?.note_off(&track_id, note);
    Ok(())
}

#[tauri::command]
fn set_master_gain(gain: f32, state: State<'_, AppState>) -> Result<(), String> {
    state.engine()?.set_master_gain(gain);
    Ok(())
}

#[tauri::command]
fn project_load(state: State<'_, AppState>) -> Result<Project, String> {
    state.engine()?.load_project()
}

#[tauri::command]
fn project_save(project: Project, state: State<'_, AppState>) -> Result<Project, String> {
    state.engine()?.set_project(project)
}

#[tauri::command]
fn import_audio(path: String, state: State<'_, AppState>) -> Result<MediaAsset, String> {
    state.engine()?.import_audio(&path)
}

#[tauri::command]
fn pick_audio_file() -> Result<Option<String>, String> {
    let picked = rfd::FileDialog::new()
        .set_title("Import audio")
        .add_filter(
            "Audio",
            &["wav", "mp3", "flac", "ogg", "oga", "m4a", "aac", "aiff", "aif", "opus"],
        )
        .pick_file();
    Ok(picked.map(|path| path.display().to_string()))
}

/// `--import <file>`: import a file on startup, so a headless demo does not
/// depend on a file dialog. Creates an audio track if the project has none.
fn import_from_args(engine: &EngineHandle, path: &str) {
    let asset = match engine.import_audio(path) {
        Ok(asset) => asset,
        Err(error) => {
            eprintln!("spicylab: --import failed: {error}");
            return;
        }
    };
    let mut project = engine.load_project().unwrap_or_default();
    if !project.tracks.iter().any(|t| t.kind == "audio") {
        project.tracks.push(Track {
            id: format!("track-{}", project.tracks.len() + 1),
            name: "Audio 1".to_string(),
            kind: "audio".to_string(),
            color: "#ff8a3d".to_string(),
            muted: false,
            solo: false,
            height: 96,
            gain: 1.0,
            pan: 0.0,
            filter: Default::default(),
            delay: Default::default(),
            synth: Default::default(),
        });
    }
    let track_id = project
        .tracks
        .iter()
        .find(|t| t.kind == "audio")
        .map(|t| t.id.clone())
        .unwrap_or_else(|| "track-1".to_string());
    let duration = asset.duration_sec;
    project.clips.push(Clip {
        id: format!("clip-{}", project.clips.len() + 1),
        track_id,
        media_id: asset.id.clone(),
        name: asset.name.clone(),
        start_beat: 0.0,
        source_offset_sec: 0.0,
        duration_sec: duration,
        gain: 1.0,
    });
    project.media.push(asset);
    if let Err(error) = engine.set_project(project) {
        eprintln!("spicylab: --import could not save the project: {error}");
    }
}

fn main() {
    let args: Vec<String> = std::env::args().collect();

    if args.iter().any(|arg| arg == "--probe-audio") {
        std::process::exit(if spicylab_engine::default_device_probe() { 0 } else { 1 });
    }
    let import_path = args
        .iter()
        .position(|a| a == "--import")
        .and_then(|i| args.get(i + 1))
        .cloned();

    let state = match spicylab_engine::start() {
        Ok(engine) => {
            let status = engine.status();
            println!(
                "spicylab: engine on {} · {} Hz · {} ch · {} frames/period · paced by {}",
                status.device,
                status.sample_rate,
                status.channels,
                status.period_frames,
                status.paced_by
            );
            if let Some(path) = &import_path {
                import_from_args(&engine, path);
            }
            AppState {
                engine: Some(engine),
                error: None,
            }
        }
        Err(error) => {
            eprintln!("spicylab: engine failed to start: {error}");
            AppState {
                engine: None,
                error: Some(error),
            }
        }
    };

    tauri::Builder::default()
        .manage(state)
        .invoke_handler(tauri::generate_handler![
            engine_status,
            transport_state,
            transport_play,
            transport_stop,
            seek,
            set_tempo,
            set_test_tone,
            project_load,
            project_save,
            import_audio,
            pick_audio_file,
            mixer_state,
            note_on,
            note_off,
            set_master_gain
        ])
        .run(tauri::generate_context!())
        .expect("error while running the SpicyLab window");
}
