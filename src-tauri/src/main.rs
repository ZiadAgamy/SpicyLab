// SpicyLab desktop shell: Tauri window around the real audio engine.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use spicylab_engine::{EngineHandle, EngineStatus, TransportState};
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

fn main() {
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
            set_tempo,
            set_test_tone
        ])
        .run(tauri::generate_context!())
        .expect("error while running the SpicyLab window");
}
