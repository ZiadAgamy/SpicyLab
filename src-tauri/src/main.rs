// SpicyLab desktop shell: Tauri window around the real audio engine.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use spicylab_engine::project::{Clip, MediaAsset, Note, Project, Track};
use spicylab_engine::{
    EngineHandle, EngineStatus, InputInfo, MixerState, RecordedTake, TransportState,
};
use tauri::{Emitter, Manager, State};

mod midi;

/// Where a clip ends on the timeline, in beats.
///
/// A MIDI clip keeps its length in beats and can have no seconds at all, so
/// reading duration_sec truncates it to nothing; audio keeps seconds, and a
/// stretched clip already carries its stretched length there.
fn clip_end_beat(clip: &Clip, project: &Project) -> f64 {
    let beats = if clip.kind == "midi" {
        clip.length_beats
    } else if clip.duration_sec > 0.0 {
        clip.duration_sec * project.tempo / 60.0
    } else {
        clip.length_beats
    };
    clip.start_beat + beats.max(0.0)
}

struct AppState {
    engine: Option<EngineHandle>,
    error: Option<String>,
    /// Set when the project given at launch could not be read, so the window
    /// can offer the backup instead of quietly opening an empty project.
    open_failure: std::sync::Mutex<Option<OpenFailure>>,
}

#[derive(Clone, serde::Serialize)]
struct BackupInfo {
    path: String,
    /// When the backup was written, in seconds since the epoch.
    when: u64,
}

#[derive(Clone, serde::Serialize)]
struct OpenFailure {
    /// The project that would not open.
    path: String,
    name: String,
    message: String,
    /// The copy kept beside it from the save before, if it still reads.
    backup: Option<BackupInfo>,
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

/// Where the audio choice is kept, so it survives a restart.
/// Where SpicyLab keeps its own settings. On Windows this is the folder the
/// installer writes to, so installer.json and the app's settings meet.
fn config_dir() -> std::path::PathBuf {
    if let Ok(base) = std::env::var("XDG_CONFIG_HOME") {
        if !base.is_empty() {
            return std::path::PathBuf::from(base).join("spicylab");
        }
    }
    if let Ok(appdata) = std::env::var("APPDATA") {
        if !appdata.is_empty() {
            return std::path::PathBuf::from(appdata).join("SpicyLab");
        }
    }
    let home = std::env::var("HOME").unwrap_or_else(|_| ".".to_string());
    std::path::PathBuf::from(home).join(".config").join("spicylab")
}

fn audio_settings_path() -> std::path::PathBuf {
    config_dir().join("audio.json")
}

fn plugin_folders_path() -> std::path::PathBuf {
    config_dir().join("plugin-folders.json")
}

/// The VST3 folder the installer was pointed at, if this machine was installed
/// with it. Written by the installer's own page.
fn installer_vst_folder() -> Option<String> {
    let text = std::fs::read_to_string(config_dir().join("installer.json")).ok()?;
    let value: serde_json::Value = serde_json::from_str(&text).ok()?;
    value
        .get("vstFolder")
        .and_then(|item| item.as_str())
        .map(|item| item.to_string())
        .filter(|item| !item.trim().is_empty())
}

/// Folders the user added to the scan.
fn read_saved_plugin_folders() -> Vec<String> {
    let text = std::fs::read_to_string(plugin_folders_path()).unwrap_or_default();
    let value: serde_json::Value = serde_json::from_str(&text).unwrap_or(serde_json::Value::Null);
    value
        .get("folders")
        .and_then(|item| item.as_array())
        .map(|list| {
            list.iter()
                .filter_map(|item| item.as_str())
                .map(|item| item.to_string())
                .collect()
        })
        .unwrap_or_default()
}

fn save_saved_plugin_folders(folders: &[String]) -> Result<(), String> {
    let path = plugin_folders_path();
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|error| format!("{dir:?}: {error}"))?;
    }
    let value = serde_json::json!({ "folders": folders });
    std::fs::write(&path, value.to_string()).map_err(|error| format!("{path:?}: {error}"))
}

/// Every folder the scan should look in: the ones the user added, plus the
/// installer's choice.
fn scan_folders() -> Vec<String> {
    let mut out = read_saved_plugin_folders();
    if let Some(dir) = installer_vst_folder() {
        if !out.iter().any(|item| item == &dir) {
            out.push(dir);
        }
    }
    out
}

/// The device and buffer the user last chose: (device, buffer frames).
fn read_audio_settings() -> (Option<String>, u32) {
    let text = std::fs::read_to_string(audio_settings_path()).unwrap_or_default();
    let value: serde_json::Value = serde_json::from_str(&text).unwrap_or(serde_json::Value::Null);
    let device = value
        .get("device")
        .and_then(|item| item.as_str())
        .map(|item| item.to_string())
        .filter(|item| !item.is_empty());
    let buffer = value
        .get("buffer")
        .and_then(|item| item.as_u64())
        .unwrap_or(0) as u32;
    (device, buffer)
}

#[tauri::command]
fn list_output_devices() -> Result<Vec<String>, String> {
    Ok(spicylab_engine::list_output_devices())
}

#[tauri::command]
fn audio_notice() -> Option<String> {
    spicylab_engine::audio_notice()
}

/// Save the choice. It is applied the next time the engine starts, which is
/// what the setup panel says next to the picker.
#[tauri::command]
fn save_audio_settings(device: Option<String>, buffer: u32) -> Result<(), String> {
    let path = audio_settings_path();
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| format!("cannot create {}: {e}", dir.display()))?;
    }
    let body = serde_json::json!({
        "device": device.unwrap_or_default(),
        "buffer": buffer,
    });
    std::fs::write(&path, serde_json::to_string_pretty(&body).unwrap_or_default())
        .map_err(|e| format!("cannot write {}: {e}", path.display()))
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
fn transport_pause(state: State<'_, AppState>) -> Result<TransportState, String> {
    let engine = state.engine()?;
    engine.pause();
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
fn set_metronome(on: bool, state: State<'_, AppState>) -> Result<TransportState, String> {
    let engine = state.engine()?;
    engine.set_metronome(on);
    Ok(engine.state())
}

#[tauri::command]
fn set_test_tone(on: bool, state: State<'_, AppState>) -> Result<TransportState, String> {
    let engine = state.engine()?;
    engine.set_test_tone(on);
    Ok(engine.state())
}

#[tauri::command]
fn input_info(state: State<'_, AppState>) -> Result<Option<InputInfo>, String> {
    state.engine().map(|engine| engine.input_info())
}

#[tauri::command]
fn list_input_devices() -> Result<Vec<String>, String> {
    Ok(spicylab_engine::list_input_devices())
}

#[tauri::command]
fn set_input_device(
    name: Option<String>,
    state: State<'_, AppState>,
) -> Result<Option<InputInfo>, String> {
    let engine = state.engine()?;
    engine.set_input_device(name)?;
    // The capture thread reopens the device off this thread; give it a moment
    // so the answer describes the device that is actually open now.
    std::thread::sleep(std::time::Duration::from_millis(500));
    Ok(engine.input_info())
}

#[tauri::command]
fn record_start(
    track_id: String,
    count_in_bars: Option<u32>,
    state: State<'_, AppState>,
) -> Result<(), String> {
    state
        .engine()?
        .record_start(&track_id, count_in_bars.unwrap_or(0))
}

/// The only place an update may come from: this project's own release assets.
const RELEASE_DOWNLOAD_PREFIX: &str = "https://github.com/ZiadAgamy/SpicyLab/releases/download/";
/// The only place the app may send him: this project's own releases.
const RELEASE_PAGE_PREFIX: &str = "https://github.com/ZiadAgamy/SpicyLab/releases/";

/// Download the published build into a staging file beside the running app.
/// Nothing is moved until the download has finished and looks like the app, so
/// a broken download leaves the old build exactly as it was.
#[cfg(target_os = "linux")]
fn staged_download(exe: &std::path::Path, url: &str) -> Result<std::path::PathBuf, String> {
    if !url.starts_with(RELEASE_DOWNLOAD_PREFIX) {
        return Err("that download is not a SpicyLab release: nothing was installed".to_string());
    }
    let staging = exe.with_extension("new");
    let _ = std::fs::remove_file(&staging);
    let status = std::process::Command::new("curl")
        .args(["-fL", "--max-time", "900", "-o"])
        .arg(&staging)
        .arg(url)
        .status()
        .map_err(|e| format!("the download could not start: {e}"))?;
    if !status.success() {
        let _ = std::fs::remove_file(&staging);
        return Err("the update could not be downloaded: the app was not changed".to_string());
    }
    let size = std::fs::metadata(&staging).map(|m| m.len()).unwrap_or(0);
    if size < 1024 * 1024 {
        let _ = std::fs::remove_file(&staging);
        return Err("the downloaded file is too small to be the app: nothing was installed".to_string());
    }
    Ok(staging)
}

/// Replace this build with the downloaded one and start it, on Linux only.
///
/// Windows and macOS builds do not take this path: a Windows install is a
/// program in a folder the app does not own, and a macOS build is a bundle, so
/// writing the downloaded file over what is running there leaves nothing that
/// starts again. Those builds offer the download page instead (see
/// version.json and UpdateNotice). An AppImage and a system-wide install are
/// refused here too, for the same reason: the file cannot be written, and
/// quitting first would leave him with no app at all.
#[cfg(target_os = "linux")]
fn self_replace(exe: &std::path::Path, url: &str) -> Result<(), String> {
    use std::os::unix::fs::PermissionsExt;
    if std::env::var_os("APPIMAGE").is_some() {
        return Err(
            "this copy runs from an AppImage, which is read-only: download the new one from the release page"
                .to_string(),
        );
    }
    let folder = exe
        .parent()
        .ok_or_else(|| "cannot find the app's folder".to_string())?;
    let probe = folder.join(".spicylab-write-check");
    if std::fs::write(&probe, b"check").is_err() {
        return Err(
            "the app's folder cannot be written to: download the new one from the release page"
                .to_string(),
        );
    }
    let _ = std::fs::remove_file(&probe);

    let staging = staged_download(exe, url)?;
    let pid = std::process::id();
    // The old file is only replaced once this process is gone. If the swap
    // fails, the old build is started again, so a failed update never leaves
    // him with nothing to run.
    let script = format!(
        "#!/bin/sh\nwhile kill -0 {pid} 2>/dev/null; do sleep 0.2; done\nif mv -f '{new}' '{exe}'; then\n  chmod +x '{exe}'\nfi\nrm -f '{new}'\nexec '{exe}'\n",
        new = staging.display(),
        exe = exe.display(),
    );
    // Named after this process, so a script left behind by an earlier run can
    // never stand in the way of this one.
    let path = std::env::temp_dir().join(format!("spicylab-update-{pid}.sh"));
    std::fs::write(&path, script).map_err(|e| format!("cannot stage the update: {e}"))?;
    let _ = std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755));
    std::process::Command::new("/bin/sh")
        .arg(&path)
        .spawn()
        .map_err(|e| format!("cannot start the update: {e}"))?;
    Ok(())
}

#[cfg(not(target_os = "linux"))]
fn self_replace(exe: &std::path::Path, url: &str) -> Result<(), String> {
    let _ = (exe, url);
    Err("this build updates by hand: download the new one from the release page".to_string())
}

/// Download the published build and hand over to it: a small script waits for
/// this process to end, swaps the files and starts the new one, so the running
/// app is never replaced under itself. Every failure comes back as a message
/// the app can show, and the app is only closed once the swap is under way.
#[tauri::command]
fn update_apply(url: String, app: tauri::AppHandle) -> Result<(), String> {
    let exe = std::env::current_exe()
        .map_err(|e| format!("cannot find the app's own file: {e}"))?;
    self_replace(&exe, &url)?;
    app.exit(0);
    Ok(())
}

/// Open the release page in the system browser. Only this project's own
/// releases, so a bad version.json cannot use it to open anything else.
#[tauri::command]
fn open_release_page(url: String) -> Result<(), String> {
    if !url.starts_with(RELEASE_PAGE_PREFIX) {
        return Err("that is not a SpicyLab release page".to_string());
    }
    #[cfg(target_os = "linux")]
    let opener = "xdg-open";
    #[cfg(target_os = "macos")]
    let opener = "open";
    #[cfg(target_os = "windows")]
    let opener = "explorer";
    std::process::Command::new(opener)
        .arg(&url)
        .spawn()
        .map(|_| ())
        .map_err(|e| format!("the browser could not be started: {e}"))
}

#[tauri::command]
fn cancel_count_in(state: State<'_, AppState>) -> Result<(), String> {
    state.engine()?.cancel_count_in();
    Ok(())
}

#[tauri::command]
fn record_stop(state: State<'_, AppState>) -> Result<RecordedTake, String> {
    state.engine()?.record_stop()
}

#[tauri::command]
fn vst_scan_report() -> Result<spicylab_engine::vst::ScanReport, String> {
    Ok(spicylab_engine::vst::scan_report(&scan_folders()))
}

#[tauri::command]
async fn vst_add_folder() -> Result<spicylab_engine::vst::ScanReport, String> {
    let picked = rfd::FileDialog::new()
        .set_title("Choose a folder of VST3 plugins")
        .pick_folder();
    if let Some(dir) = picked {
        let text = dir.to_string_lossy().to_string();
        let mut saved = read_saved_plugin_folders();
        if !saved.iter().any(|item| item == &text) {
            saved.push(text);
            save_saved_plugin_folders(&saved)?;
        }
    }
    Ok(spicylab_engine::vst::scan_report(&scan_folders()))
}

#[tauri::command]
fn vst_scan(state: State<'_, AppState>) -> Result<Vec<spicylab_engine::vst::VstInfo>, String> {
    state.engine().map(|engine| engine.vst_scan())
}

#[tauri::command]
fn vst_add(
    channel: String,
    path: String,
    state: State<'_, AppState>,
) -> Result<Vec<spicylab_engine::vst::VstParam>, String> {
    state.engine()?.vst_add(&channel, &path)
}

#[tauri::command]
fn vst_remove(channel: String, state: State<'_, AppState>) -> Result<(), String> {
    eprintln!("spicylab: vst_remove called for {channel}");
    state.engine()?.vst_remove(&channel);
    Ok(())
}

#[tauri::command]
fn vst_info(
    channel: String,
    state: State<'_, AppState>,
) -> Result<Option<spicylab_engine::vst::VstInfo>, String> {
    Ok(state.engine()?.vst_info(&channel))
}

#[tauri::command]
fn vst_params(
    channel: String,
    state: State<'_, AppState>,
) -> Result<Vec<spicylab_engine::vst::VstParam>, String> {
    Ok(state.engine()?.vst_params(&channel))
}

#[tauri::command]
fn vst_set_param(
    channel: String,
    id: u32,
    value: f64,
    state: State<'_, AppState>,
) -> Result<(), String> {
    state.engine()?.vst_set_param(&channel, id, value);
    Ok(())
}

#[tauri::command]
fn vst_set_enabled(
    channel: String,
    on: bool,
    state: State<'_, AppState>,
) -> Result<(), String> {
    state.engine()?.vst_set_enabled(&channel, on);
    Ok(())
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
fn note_on_vel(track_id: String, note: u8, state: State<'_, AppState>, velocity: u8,
) -> Result<(), String> {
    state.engine()?.note_on_vel(&track_id, note, velocity as f32 / 127.0);
    Ok(())
}

#[tauri::command]
fn note_off(track_id: String, note: u8, state: State<'_, AppState>) -> Result<(), String> {
    state.engine()?.note_off(&track_id, note);
    Ok(())
}

#[tauri::command]
fn set_loop(on: bool, start_beat: f64, end_beat: f64, state: State<'_, AppState>) -> Result<(), String> {
    state.engine()?.set_loop(on, start_beat, end_beat);
    Ok(())
}

#[tauri::command]
fn loop_region(state: State<'_, AppState>) -> Result<(bool, f64, f64), String> {
    Ok(state.engine()?.loop_region())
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
fn project_path(state: State<'_, AppState>) -> Result<String, String> {
    Ok(state.engine()?.project_path().display().to_string())
}

/// What to tell the window when a project will not open: the error, and the
/// backup beside it if that one still reads.
fn open_failure_for(path: &str, message: &str) -> OpenFailure {
    let mut backup_path = std::path::PathBuf::from(path);
    let mut name = backup_path
        .file_name()
        .map(|n| n.to_os_string())
        .unwrap_or_default();
    name.push(".bak");
    backup_path.set_file_name(name);
    let backup = match std::fs::metadata(&backup_path) {
        Ok(meta) if EngineHandle::project_parses(&backup_path.display().to_string()) => {
            let when = meta
                .modified()
                .ok()
                .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                .map(|d| d.as_secs())
                .unwrap_or(0);
            Some(BackupInfo {
                path: backup_path.display().to_string(),
                when,
            })
        }
        _ => None,
    };
    OpenFailure {
        path: path.to_string(),
        name: std::path::Path::new(path)
            .file_name()
            .map(|n| n.to_string_lossy().to_string())
            .unwrap_or_else(|| path.to_string()),
        message: message.to_string(),
        backup,
    }
}

/// The project that would not open at launch, for the window to ask about.
#[tauri::command]
fn project_open_failure(state: State<'_, AppState>) -> Option<OpenFailure> {
    state.open_failure.lock().ok().and_then(|f| f.clone())
}

/// Put the backup back in place of the project that would not open.
#[tauri::command]
fn project_recover_backup(state: State<'_, AppState>) -> Result<Project, String> {
    let failure = state
        .open_failure
        .lock()
        .ok()
        .and_then(|f| f.clone())
        .ok_or_else(|| "there is nothing to recover".to_string())?;
    let backup = failure
        .backup
        .clone()
        .ok_or_else(|| "this project has no backup".to_string())?;
    let engine = state.engine()?;
    let project = engine.open_project(&backup.path)?;
    let saved = engine.save_as(&failure.path, project)?;
    if let Ok(mut slot) = state.open_failure.lock() {
        *slot = None;
    }
    Ok(saved)
}

/// Keep the project as it is: an empty one, because the file would not open.
#[tauri::command]
fn project_dismiss_failure(state: State<'_, AppState>) {
    if let Ok(mut slot) = state.open_failure.lock() {
        *slot = None;
    }
}

#[tauri::command]
fn project_open(path: String, state: State<'_, AppState>) -> Result<Project, String> {
    state.engine()?.open_project(&path)
}

#[tauri::command]
fn project_save_as(path: String, project: Project, state: State<'_, AppState>) -> Result<Project, String> {
    state.engine()?.save_as(&path, project)
}

#[tauri::command]
fn project_save_packed(
    path: String,
    project: Project,
    state: State<'_, AppState>,
) -> Result<Project, String> {
    state.engine()?.save_packed(&path, project)
}

/// Choose the cover picture that goes into the project details.
#[tauri::command]
fn pick_cover_image(window: tauri::WebviewWindow) -> Result<Option<String>, String> {
    let picked = rfd::FileDialog::new()
        .set_parent(&window)
        .set_title("Choose a cover image")
        .add_filter("Image", &["png", "jpg", "jpeg", "gif", "webp"])
        .pick_file();
    Ok(picked.map(|path| path.display().to_string()))
}

#[tauri::command]
fn pick_project_file(window: tauri::WebviewWindow) -> Result<Option<String>, String> {
    let picked = rfd::FileDialog::new().set_parent(&window)
        .set_title("Save a single-file project")
        .add_filter("SpicyLab project", &["spicy"])
        .set_file_name("Song.spicy")
        .save_file();
    // The dialog can add its extension to a name that already has one; a file
    // called song.spicy.spicy is not what anyone typed.
    Ok(picked.map(|path| {
        let text = path.display().to_string();
        text.strip_suffix(".spicy.spicy")
            .map(|stem| format!("{stem}.spicy"))
            .unwrap_or(text)
    }))
}

#[tauri::command]
fn pick_open_project(window: tauri::WebviewWindow) -> Result<Option<String>, String> {
    let picked = rfd::FileDialog::new().set_parent(&window)
        .set_title("Open a SpicyLab project")
        .add_filter("SpicyLab project", &["spicy"])
        .pick_file();
    Ok(picked.map(|path| path.display().to_string()))
}

#[tauri::command]
fn project_new(
    path: String,
    project: Project,
    state: State<'_, AppState>,
) -> Result<Project, String> {
    state.engine()?.new_project(&path, project)
}

/// Where a new project's file goes: the save dialog starts in the folder of the
/// project that is open, named after the project he typed.
#[tauri::command]
fn pick_new_project(
    window: tauri::WebviewWindow,
    suggest: String,
    state: State<'_, AppState>,
) -> Result<Option<String>, String> {
    let mut dialog = rfd::FileDialog::new().set_parent(&window)
        .set_title("Where should the new project live?")
        .add_filter("SpicyLab project", &["spicy"])
        .set_file_name(format!("{suggest}.spicy"));
    if let Some(dir) = state.engine()?.project_path().parent().map(|p| p.to_path_buf()) {
        if dir.is_dir() {
            dialog = dialog.set_directory(dir);
        }
    }
    let picked = dialog.save_file();
    Ok(picked.map(|path| {
        let text = path.display().to_string();
        text.strip_suffix(".spicy.spicy")
            .map(|stem| format!("{stem}.spicy"))
            .unwrap_or(text)
    }))
}

#[tauri::command]
fn project_save(project: Project, state: State<'_, AppState>) -> Result<Project, String> {
    state.engine()?.set_project(project)
}

#[derive(serde::Serialize)]
struct SampleEntry {
    pack: String,
    name: String,
    path: String,
    bytes: u64,
}

/// Where the shipped samples live: beside the executable in a packaged build,
/// or the repo's `samples` folder while working from a checkout.
fn samples_root(app: &tauri::AppHandle) -> Option<std::path::PathBuf> {
    if let Ok(dir) = std::env::var("SPICYLAB_SAMPLES") {
        let path = std::path::PathBuf::from(dir);
        if path.is_dir() {
            return Some(path);
        }
    }
    // An installed build keeps the pack in the bundle's resource folder.
    if let Ok(dir) = app.path().resource_dir() {
        let candidate = dir.join("samples");
        if candidate.is_dir() {
            return Some(candidate);
        }
    }
    let exe = std::env::current_exe().ok()?;
    let dir = exe.parent()?.to_path_buf();
    for candidate in [dir.join("samples"), dir.join("../samples"), dir.join("../../samples")] {
        if candidate.is_dir() {
            return Some(candidate);
        }
    }
    None
}

/// Every WAV in every pack folder under the samples root. The browser shows
/// exactly this list, so a sample on disk is a sample in the shelf.
#[tauri::command]
fn list_samples(app: tauri::AppHandle) -> Result<Vec<SampleEntry>, String> {
    let root = samples_root(&app)
        .ok_or_else(|| "no samples folder found for this install".to_string())?;
    let mut out = Vec::new();
    for pack in std::fs::read_dir(&root).map_err(|e| e.to_string())? {
        let pack = pack.map_err(|e| e.to_string())?;
        if !pack.path().is_dir() {
            continue;
        }
        let pack_name = pack.file_name().to_string_lossy().to_string();
        for file in std::fs::read_dir(pack.path()).map_err(|e| e.to_string())? {
            let file = file.map_err(|e| e.to_string())?;
            let name = file.file_name().to_string_lossy().to_string();
            if !name.to_lowercase().ends_with(".wav") {
                continue;
            }
            let bytes = file.metadata().map(|m| m.len()).unwrap_or(0);
            out.push(SampleEntry {
                pack: pack_name.clone(),
                name,
                path: file.path().display().to_string(),
                bytes,
            });
        }
    }
    out.sort_by(|a, b| (&a.pack, &a.name).cmp(&(&b.pack, &b.name)));
    Ok(out)
}

#[tauri::command]
fn import_audio(path: String, state: State<'_, AppState>) -> Result<MediaAsset, String> {
    state.engine()?.import_audio(&path)
}

/// Decode standard base64, the way the clip editor hands its rendered WAV over.
fn base64_decode(text: &str) -> Result<Vec<u8>, String> {
    fn value(byte: u8) -> Option<u8> {
        match byte {
            b'A'..=b'Z' => Some(byte - b'A'),
            b'a'..=b'z' => Some(byte - b'a' + 26),
            b'0'..=b'9' => Some(byte - b'0' + 52),
            b'+' => Some(62),
            b'/' => Some(63),
            _ => None,
        }
    }
    let mut out = Vec::with_capacity(text.len() / 4 * 3);
    let mut block = [0u8; 4];
    let mut count = 0usize;
    for byte in text.bytes() {
        if byte == b'=' {
            break;
        }
        if byte.is_ascii_whitespace() {
            continue;
        }
        let part = value(byte).ok_or_else(|| "the edit came through garbled".to_string())?;
        block[count] = part;
        count += 1;
        if count == 4 {
            out.push((block[0] << 2) | (block[1] >> 4));
            out.push((block[1] << 4) | (block[2] >> 2));
            out.push((block[2] << 6) | block[3]);
            count = 0;
        }
    }
    match count {
        2 => out.push((block[0] << 2) | (block[1] >> 4)),
        3 => {
            out.push((block[0] << 2) | (block[1] >> 4));
            out.push((block[1] << 4) | (block[2] >> 2));
        }
        _ => {}
    }
    Ok(out)
}

/// The clip editor's rendered audio arrives as a base64 WAV. It is written to a
/// scratch file and imported through the same path as any other file, so it
/// lands in the project's media folder with its own id, hash and peaks. The
/// sample it came from is never touched.
#[tauri::command]
fn save_edited_audio(
    name: String,
    wav_b64: String,
    state: State<'_, AppState>,
) -> Result<MediaAsset, String> {
    let engine = state.engine()?;
    let bytes = base64_decode(&wav_b64)?;
    if bytes.len() < 44 || &bytes[0..4] != b"RIFF" {
        return Err("the edit did not come through as a WAV file".to_string());
    }
    let safe: String = name
        .chars()
        .map(|c| {
            if c.is_alphanumeric() || c == ' ' || c == '-' || c == '_' || c == '.' {
                c
            } else {
                '_'
            }
        })
        .collect();
    let stem = safe.trim().trim_end_matches(".wav");
    let stem = if stem.is_empty() { "edit" } else { stem };
    // A scratch folder of its own, so the file can keep the name the user will
    // see on the clip without two edits colliding.
    let dir = std::env::temp_dir().join(format!("spicylab-edit-{}", std::process::id()));
    std::fs::create_dir_all(&dir).map_err(|e| format!("cannot write the edit: {e}"))?;
    let path = dir.join(format!("{stem}.wav"));
    std::fs::write(&path, &bytes).map_err(|e| format!("cannot write the edit: {e}"))?;
    let imported = engine.import_audio(&path.display().to_string());
    let _ = std::fs::remove_file(&path);
    let _ = std::fs::remove_dir(&dir);
    imported
}

/// Where to write an export, chosen with the system dialog.
#[tauri::command]
fn pick_export_path(window: tauri::WebviewWindow, format: String) -> Result<Option<String>, String> {
    let (label, ext) = match format.as_str() {
        "mp3" => ("MP3 audio", "mp3"),
        "flac" => ("FLAC audio", "flac"),
        "ogg" => ("Ogg Vorbis audio", "ogg"),
        "opus" => ("Opus audio", "opus"),
        "m4a" => ("M4A audio", "m4a"),
        _ => ("WAV audio", "wav"),
    };
    let picked = rfd::FileDialog::new()
        .set_parent(&window)
        .set_title("Export mix")
        .add_filter(label, &[ext])
        .set_file_name(format!("SpicyLab mix.{ext}"))
        .save_file();
    Ok(picked.map(|path| path.display().to_string()))
}

/// Render the project offline and write it in the chosen format.
/// Freeze a channel: render it on its own and play that render in place of its
/// clips, so its instrument and effects stop costing anything while the mix
/// sounds the same. Freezing the same channel again puts its clips back.
#[tauri::command]
fn track_freeze(track_id: String, state: State<'_, AppState>) -> Result<Project, String> {
    let engine = state.engine()?;
    let mut project = engine.load_project()?;
    let index = project
        .tracks
        .iter()
        .position(|track| track.id == track_id)
        .ok_or_else(|| "that channel is not in this project".to_string())?;

    if project.tracks[index].frozen {
        let back = project.tracks[index].frozen_clips.clone();
        project
            .clips
            .retain(|clip| !(clip.track_id == track_id && clip.name == "Frozen"));
        project.clips.extend(back);
        project.tracks[index].frozen = false;
        project.tracks[index].frozen_clips.clear();
        let path = engine.project_path().display().to_string();
        let saved = engine.save_as(&path, project)?;
        return Ok(saved);
    }

    let end = project
        .clips
        .iter()
        .filter(|clip| clip.track_id == track_id)
        .map(|clip| clip_end_beat(clip, &project))
        .fold(0.0f64, f64::max);
    if end <= 0.0 {
        return Err("Nothing to freeze: this channel has no clips on the timeline.".to_string());
    }
    let rendered = engine.render_stem(&project, &track_id, end)?;
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let temp = std::env::temp_dir().join(format!("spicylab-freeze-{stamp}.wav"));
    spicylab_engine::export::encode(&rendered, &temp, "wav", 32, 0)?;
    let asset = engine.import_audio(&temp.display().to_string())?;
    let _ = std::fs::remove_file(&temp);

    let taken: Vec<Clip> = project
        .clips
        .iter()
        .filter(|clip| clip.track_id == track_id)
        .cloned()
        .collect();
    project.clips.retain(|clip| clip.track_id != track_id);
    project.media.push(asset.clone());
    project.clips.push(Clip {
        id: format!("clip-frozen-{stamp}"),
        track_id: track_id.clone(),
        media_id: asset.id.clone(),
        name: "Frozen".to_string(),
        start_beat: 0.0,
        duration_sec: rendered.seconds,
        ..Default::default()
    });
    project.tracks[index].frozen = true;
    project.tracks[index].frozen_clips = taken;
    let path = engine.project_path().display().to_string();
    let saved = engine.save_as(&path, project)?;
    Ok(saved)
}

#[tauri::command]
fn export_audio(
    path: String,
    format: String,
    bit_depth: u32,
    bitrate_kbps: u32,
    state: State<'_, AppState>,
) -> Result<String, String> {
    let engine = state.engine()?;
    let project = engine.load_project()?;
    let end = project
        .clips
        .iter()
        .map(|clip| clip_end_beat(clip, &project))
        .fold(0.0f64, f64::max)
        .max(4.0);
    let rendered = engine.render(&project, end)?;
    // An export that lands silent is worse than no export: say so instead of
    // writing a file that looks like a finished mix.
    let peak = rendered.samples.iter().fold(0.0f32, |acc, s| acc.max(s.abs()));
    if peak <= 1e-6 {
        let tracks = project.tracks.len();
        let muted = project.tracks.iter().filter(|track| track.muted).count();
        let message = if tracks > 0 && muted == tracks {
            "Nothing to export: every track is muted.".to_string()
        } else if project.clips.is_empty() {
            "Nothing to export: the arrangement has no clips.".to_string()
        } else {
            "The mix came out silent: check the track levels and the clips on the timeline.".to_string()
        };
        return Err(message);
    }
    let report = spicylab_engine::export::encode_with_meta(
        &rendered,
        std::path::Path::new(&path),
        &format,
        bit_depth,
        bitrate_kbps,
        Some(&project.meta),
    )?;
    Ok(format!(
        "{} · {:.1} s · {:.1} MB",
        report.path,
        report.seconds,
        report.bytes as f64 / 1_048_576.0
    ))
}

/// Write each track as its own file beside the mix, so a song can be handed on
/// with every part separate. Muted tracks are skipped, and each stem carries its
/// own level, pan and effects but not the master chain.
#[tauri::command]
fn export_stems(
    path: String,
    format: String,
    bit_depth: u32,
    bitrate_kbps: u32,
    state: State<'_, AppState>,
) -> Result<String, String> {
    let engine = state.engine()?;
    let project = engine.load_project()?;
    if project.tracks.is_empty() {
        return Err("Nothing to export: the project has no tracks.".to_string());
    }
    let end = project
        .clips
        .iter()
        .map(|clip| clip_end_beat(clip, &project))
        .fold(0.0f64, f64::max)
        .max(4.0);
    let mix = std::path::Path::new(&path);
    let dir = mix.parent().unwrap_or(std::path::Path::new(".")).to_path_buf();
    let stem = mix
        .file_stem()
        .map(|name| name.to_string_lossy().to_string())
        .unwrap_or_else(|| project.name.clone());
    let ext = mix
        .extension()
        .map(|value| value.to_string_lossy().to_string())
        .unwrap_or_else(|| format.clone());
    // The mix itself first, at the path he picked, then a file for each track.
    let mix_render = engine.render(&project, end)?;
    let mix_peak = mix_render.samples.iter().fold(0.0f32, |acc, s| acc.max(s.abs()));
    if mix_peak <= 1e-6 {
        return Err("The mix came out silent: check the track levels and the clips.".to_string());
    }
    spicylab_engine::export::encode(&mix_render, mix, &format, bit_depth, bitrate_kbps)?;
    let mut written: Vec<String> = Vec::new();
    let mut silent: Vec<String> = Vec::new();
    for track in project.tracks.iter() {
        if track.muted {
            continue;
        }
        let rendered = engine.render_stem(&project, &track.id, end)?;
        let peak = rendered.samples.iter().fold(0.0f32, |acc, s| acc.max(s.abs()));
        if peak <= 1e-6 {
            silent.push(track.name.clone());
            continue;
        }
        // A track name can hold a slash or a colon; neither belongs in a file name.
        let safe: String = track
            .name
            .chars()
            .map(|c| if c == '/' || c == '\\' || c == ':' { '-' } else { c })
            .collect();
        let target = dir.join(format!("{stem} - {safe}.{ext}"));
        spicylab_engine::export::encode(&rendered, &target, &format, bit_depth, bitrate_kbps)?;
        written.push(target.display().to_string());
    }
    if written.is_empty() {
        return Err("Nothing to export: every track came out silent.".to_string());
    }
    let mut message = format!(
        "the mix and {} {}",
        written.len(),
        if written.len() == 1 { "stem" } else { "stems" }
    );
    if !silent.is_empty() {
        message.push_str(&format!(" · silent: {}", silent.join(", ")));
    }
    Ok(message)
}

#[tauri::command]
fn pick_audio_file(window: tauri::WebviewWindow) -> Result<Option<String>, String> {
    let picked = rfd::FileDialog::new().set_parent(&window)
        .set_title("Import audio")
        .add_filter(
            "Audio",
            &["wav", "mp3", "flac", "ogg", "oga", "m4a", "aac", "aiff", "aif", "opus"],
        )
        .pick_file();
    Ok(picked.map(|path| path.display().to_string()))
}

/// `--window-size 1000x717`: pin the window size, for layout proofs.
fn size_arg(args: &[String]) -> Option<(f64, f64)> {
    let index = args.iter().position(|arg| arg == "--window-size")?;
    let value = args.get(index + 1)?;
    let (width, height) = value.split_once('x')?;
    Some((width.parse().ok()?, height.parse().ok()?))
}

/// `--tab instrument`: open the dock on a given tab, for proofs.
#[tauri::command]
fn launch_tab() -> Option<String> {
    let args: Vec<String> = std::env::args().collect();
    let index = args.iter().position(|arg| arg == "--tab")?;
    args.get(index + 1).cloned()
}

/// `--export`: open the export dialog on launch, for proofs.
#[tauri::command]
fn launch_export() -> bool {
    std::env::args().any(|arg| arg == "--export")
}

/// `--history-demo`: run an edit, an undo and a redo on a copy of the open
/// project so the history can be checked without touching the real one.
#[tauri::command]
fn launch_history_demo() -> bool {
    std::env::args().any(|arg| arg == "--history-demo")
}

/// `--zoom-demo`: wheel over the arrangement on launch, for proofs.
#[tauri::command]
fn launch_zoom_demo() -> bool {
    std::env::args().any(|arg| arg == "--zoom-demo")
}

/// `--record-demo`: arm the first audio track, record a couple of seconds and
/// stop, so the capture path can be checked without touching the mouse.
#[tauri::command]
fn launch_record_demo() -> bool {
    std::env::args().any(|arg| arg == "--record-demo")
}

/// `--octave-demo`: select the first instrument track and set its octave to
/// +1 on launch, so the keyboard labels can be seen following it.
#[tauri::command]
fn launch_octave_demo() -> bool {
    std::env::args().any(|arg| arg == "--octave-demo")
}

/// `--about`: open the About panel on launch, for proofs.
#[tauri::command]
fn launch_about() -> bool {
    std::env::args().any(|arg| arg == "--about")
}

/// Window title carries the open project file name.
fn project_title(path: &std::path::Path) -> String {
    let name = path
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| "Untitled.spicy".to_string());
    format!("SpicyLab - {name}")
}

fn apply_title(app: &tauri::AppHandle, path: &std::path::Path) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.set_title(&project_title(path));
    }
}

/// The project path from argv: `--open <file>` or a bare `.spicy` argument.
fn project_arg(args: &[String]) -> Option<String> {
    if let Some(index) = args.iter().position(|arg| arg == "--open") {
        return args.get(index + 1).cloned();
    }
    args.iter()
        .skip(1)
        .find(|arg| arg.to_lowercase().ends_with(".spicy"))
        .cloned()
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
            sample: None,
            fx: Vec::new(),
            automation: Vec::new(),
            show_automation: false,
            auto_param: "gain".to_string(),
            vst: None,
            bus: false,
            output: None,
            sends: Vec::new(),
            frozen: false,
            frozen_clips: Vec::new(),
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
        kind: "audio".to_string(),
        length_beats: 0.0,
        notes: Vec::new(),
        stretch: 1.0,
        mode: "stretch".to_string(),
        follow_tempo: false,
        source_tempo: 0.0,
        ..Clip::default()
    });
    project.media.push(asset);
    if let Err(error) = engine.set_project(project) {
        eprintln!("spicylab: --import could not save the project: {error}");
    }
}


/// Where the window was last left: size, position, and whether it was
/// maximised. Kept in the app's own config directory, never in the project.
#[derive(serde::Serialize, serde::Deserialize, Clone, Copy)]
struct WindowState {
    x: i32,
    y: i32,
    width: u32,
    height: u32,
    maximized: bool,
}

fn window_state_path(app: &tauri::AppHandle) -> Option<std::path::PathBuf> {
    let dir = app.path().app_config_dir().ok()?;
    Some(dir.join("window.json"))
}

fn load_window_state(app: &tauri::AppHandle) -> Option<WindowState> {
    let path = window_state_path(app)?;
    let text = std::fs::read_to_string(path).ok()?;
    serde_json::from_str(&text).ok()
}

fn save_window_state(app: &tauri::AppHandle) {
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    let maximized = window.is_maximized().unwrap_or(false);
    let scale = window.scale_factor().unwrap_or(1.0);
    let position = window.outer_position().ok();
    let size = window.inner_size().ok();
    let (Some(position), Some(size)) = (position, size) else {
        return;
    };
    let state = WindowState {
        x: position.x,
        y: position.y,
        width: (size.width as f64 / scale).round() as u32,
        height: (size.height as f64 / scale).round() as u32,
        maximized,
    };
    let Some(path) = window_state_path(app) else {
        return;
    };
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    if let Ok(text) = serde_json::to_string(&state) {
        let _ = std::fs::write(path, text);
    }
}

/// Bring a remembered window back, kept inside the screen it was left on so a
/// smaller monitor or a panel at the top cannot push it off the edge.
fn restore_window(app: &tauri::AppHandle, window: &tauri::WebviewWindow) {
    let Some(state) = load_window_state(app) else {
        // Nothing remembered yet: open filling the screen, which is what he
        // asked for on a fresh install.
        let _ = window.maximize();
        return;
    };
    if state.maximized {
        let _ = window.maximize();
        return;
    }
    let mut width = state.width.clamp(860, 8000);
    let mut height = state.height.clamp(600, 8000);
    if let Ok(Some(monitor)) = window.current_monitor() {
        let size = monitor.size();
        let scale = monitor.scale_factor();
        let max_width = (size.width as f64 / scale).round() as u32;
        let max_height = (size.height as f64 / scale).round() as u32;
        width = width.min(max_width);
        height = height.min(max_height);
    }
    let _ = window.set_size(tauri::LogicalSize::new(width, height));
    let _ = window.set_position(tauri::PhysicalPosition::new(state.x, state.y));
}

/// The value after `--flag`, when the flag is on the command line.
fn arg_after(args: &[String], flag: &str) -> Option<String> {
    args.iter()
        .position(|arg| arg == flag)
        .and_then(|index| args.get(index + 1))
        .cloned()
}

/// An id that nothing in the project is using yet.
fn fresh_id(prefix: &str, taken: &[String]) -> String {
    let mut number = taken.len() + 1;
    loop {
        let candidate = format!("{prefix}-{number}");
        if !taken.iter().any(|id| id == &candidate) {
            return candidate;
        }
        number += 1;
    }
}

/// Read a MIDI file into the open project: every part that has notes becomes an
/// instrument channel with one clip, laid out from the top of the timeline.
/// The project is saved, so the import is on disk the moment it appears.
fn midi_into_project(engine: &EngineHandle, path: &str) -> Result<Project, String> {
    let bytes = std::fs::read(path).map_err(|error| format!("cannot read {path}: {error}"))?;
    let smf = spicylab_engine::smf::parse(&bytes)?;
    let mut project = engine.load_project()?;
    // An empty project takes the file's meter and tempo; a project that
    // already has music keeps its own timing, so an import cannot retime work
    // that is already there.
    if project.tracks.is_empty() {
        project.time_sig = [smf.time_sig.0 as u32, smf.time_sig.1 as u32];
        project.tempo = smf.tempo;
        project.tempo_changes = smf
            .tempo_changes
            .iter()
            .map(|(beat, bpm)| spicylab_engine::project::TempoChange {
                beat: *beat,
                bpm: *bpm,
            })
            .collect();
    }
    let bar = project.time_sig.first().copied().unwrap_or(4).max(1) as f64;
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let palette = ["#d9382f", "#c08a3e", "#4e8f86", "#4e7fb0", "#8b6fae"];
    let mut added = 0usize;
    for part in smf.tracks.iter() {
        if part.notes.is_empty() {
            continue;
        }
        added += 1;
        let track_ids: Vec<String> = project.tracks.iter().map(|t| t.id.clone()).collect();
        let track_id = fresh_id("track", &track_ids);
        let name = if part.name.is_empty() {
            format!("MIDI {added}")
        } else {
            part.name.clone()
        };
        let color = palette[project.tracks.len() % palette.len()].to_string();
        project.tracks.push(Track {
            id: track_id.clone(),
            name: name.clone(),
            kind: "instrument".to_string(),
            color,
            ..Default::default()
        });
        let end = part
            .notes
            .iter()
            .map(|note| note.start + note.length)
            .fold(0.0f64, f64::max);
        let length_beats = ((end / bar).ceil().max(1.0)) * bar;
        let clip_ids: Vec<String> = project.clips.iter().map(|c| c.id.clone()).collect();
        let clip_id = fresh_id(&format!("clip-midi-{stamp}"), &clip_ids);
        let mut clip = Clip {
            id: clip_id,
            track_id,
            name,
            start_beat: 0.0,
            kind: "midi".to_string(),
            length_beats,
            ..Default::default()
        };
        clip.notes = part
            .notes
            .iter()
            .enumerate()
            .map(|(index, note)| Note {
                id: format!("note-{stamp}-{added}-{index}"),
                pitch: note.pitch,
                start: note.start,
                length: note.length,
                velocity: note.velocity,
            })
            .collect();
        project.clips.push(clip);
    }
    if added == 0 {
        return Err("that MIDI file has no notes in it".to_string());
    }
    let path = engine.project_path().display().to_string();
    engine.save_as(&path, project)
}

/// Write the project's notes out as a MIDI file. Returns how many notes went in.
fn midi_out_of_project(engine: &EngineHandle, path: &str) -> Result<usize, String> {
    let project = engine.load_project()?;
    let mut parts = Vec::new();
    let mut count = 0usize;
    for track in project.tracks.iter() {
        if track.bus {
            continue;
        }
        let mut notes = Vec::new();
        for clip in project
            .clips
            .iter()
            .filter(|clip| clip.track_id == track.id && clip.kind == "midi")
        {
            for note in clip.notes.iter() {
                notes.push(spicylab_engine::smf::SmfNote {
                    pitch: note.pitch,
                    start: clip.start_beat + note.start,
                    length: note.length,
                    velocity: note.velocity,
                });
            }
        }
        if notes.is_empty() {
            continue;
        }
        count += notes.len();
        parts.push(spicylab_engine::smf::SmfTrack {
            name: track.name.clone(),
            notes,
        });
    }
    if parts.is_empty() {
        return Err("this project has no MIDI notes to write out".to_string());
    }
    let smf = spicylab_engine::smf::Smf {
        ppq: 960,
        tempo: project.tempo,
        tempo_changes: project
            .tempo_changes
            .iter()
            .map(|change| (change.beat, change.bpm))
            .collect(),
        time_sig: (
            project.time_sig.first().copied().unwrap_or(4).min(255) as u8,
            project.time_sig.get(1).copied().unwrap_or(4).min(255) as u8,
        ),
        tracks: parts,
    };
    let bytes = spicylab_engine::smf::write(&smf);
    std::fs::write(path, &bytes).map_err(|error| format!("cannot write {path}: {error}"))?;
    Ok(count)
}

#[tauri::command]
fn midi_import(window: tauri::WebviewWindow, state: State<'_, AppState>) -> Result<Project, String> {
    let picked = rfd::FileDialog::new()
        .set_parent(&window)
        .set_title("Import a MIDI file")
        .add_filter("MIDI", &["mid", "midi", "smf"])
        .pick_file();
    let path = picked.ok_or_else(|| "no MIDI file picked".to_string())?;
    let engine = state.engine()?;
    midi_into_project(&engine, &path.display().to_string())
}

#[tauri::command]
fn midi_export(window: tauri::WebviewWindow, state: State<'_, AppState>) -> Result<String, String> {
    let engine = state.engine()?;
    let project = engine.load_project()?;
    let picked = rfd::FileDialog::new()
        .set_parent(&window)
        .set_title("Export MIDI")
        .add_filter("MIDI", &["mid"])
        .set_file_name(format!("{}.mid", project.name))
        .save_file();
    let path = picked.ok_or_else(|| "no place picked to save the MIDI file".to_string())?;
    let path = path.display().to_string();
    midi_out_of_project(&engine, &path)?;
    Ok(path)
}

/// Render the whole project to a file, for headless proofs: the same render the
/// export dialog uses. Returns how many seconds it wrote.
fn render_from_args(engine: &EngineHandle, path: &str) -> Result<f64, String> {
    let project = engine.load_project()?;
    let end = project
        .clips
        .iter()
        .map(|clip| clip_end_beat(clip, &project))
        .fold(0.0f64, f64::max)
        .max(4.0);
    let rendered = engine.render(&project, end)?;
    // The extension picks the format, so a headless render can be any of the
    // ones the export writes, with the project's details in the file.
    let format = std::path::Path::new(path)
        .extension()
        .map(|ext| ext.to_string_lossy().to_ascii_lowercase())
        .unwrap_or_else(|| "wav".to_string());
    spicylab_engine::export::encode_with_meta(
        &rendered,
        std::path::Path::new(path),
        &format,
        24,
        256,
        Some(&project.meta),
    )?;
    Ok(rendered.seconds)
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
    let open_path = project_arg(&args);
    let midi_in = arg_after(&args, "--midi-in");
    let render_out = arg_after(&args, "--render");
    let midi_out = arg_after(&args, "--midi-out");

    let (wanted_device, wanted_buffer) = read_audio_settings();
    let state = match spicylab_engine::start_with(wanted_device, wanted_buffer) {
        Ok(engine) => {
            let mut open_failure: Option<OpenFailure> = None;
            let status = engine.status();
            println!(
                "spicylab: engine on {} · {} Hz · {} ch · {} frames/period · paced by {}",
                status.device,
                status.sample_rate,
                status.channels,
                status.period_frames,
                status.paced_by
            );
            if let Some(path) = &open_path {
                match engine.open_project(path) {
                    Ok(project) => println!(
                        "spicylab: opened {} ({} tracks)",
                        path,
                        project.tracks.len()
                    ),
                    Err(error) => {
                        eprintln!("spicylab: cannot open {path}: {error}");
                        open_failure = Some(open_failure_for(path, &error));
                    }
                }
            }
            if let Some(path) = &import_path {
                import_from_args(&engine, path);
            }
            if let Some(path) = &midi_in {
                match midi_into_project(&engine, path) {
                    Ok(project) => println!(
                        "spicylab: imported MIDI {path} ({} tracks, {} clips)",
                        project.tracks.len(),
                        project.clips.len()
                    ),
                    Err(error) => eprintln!("spicylab: --midi-in failed: {error}"),
                }
            }
            if let Some(path) = &render_out {
                match render_from_args(&engine, path) {
                    Ok(seconds) => println!("spicylab: rendered {seconds:.3} seconds to {path}"),
                    Err(error) => eprintln!("spicylab: --render failed: {error}"),
                }
            }
            if let Some(path) = &midi_out {
                match midi_out_of_project(&engine, path) {
                    Ok(count) => println!("spicylab: wrote {count} notes to {path}"),
                    Err(error) => eprintln!("spicylab: --midi-out failed: {error}"),
                }
            }
            AppState {
                engine: Some(engine),
                error: None,
                open_failure: std::sync::Mutex::new(open_failure),
            }
        }
        Err(error) => {
            eprintln!("spicylab: engine failed to start: {error}");
            AppState {
                engine: None,
                error: Some(error),
                open_failure: std::sync::Mutex::new(None),
            }
        }
    };

    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, argv, _cwd| {
            // A second launch (double-clicking a .spicy file) forwards its path
            // to this instance instead of starting another copy.
            if let Some(path) = project_arg(&argv) {
                let engine = app.state::<AppState>();
                if let Ok(engine) = engine.engine() {
                    match engine.open_project(&path) {
                        Ok(_) => {
                            apply_title(app, std::path::Path::new(&path));
                            let _ = app.emit("spicylab://project-opened", path);
                        }
                        Err(error) => {
                            eprintln!("spicylab: cannot open {path}: {error}");
                            if let Ok(mut slot) = app.state::<AppState>().open_failure.lock() {
                                *slot = Some(open_failure_for(&path, &error));
                            }
                            let _ = app.emit("spicylab://open-failed", ());
                        }
                    }
                }
            }
        }))
        .manage(state)
        .manage(midi::MidiState::new())
        .setup(|app| {
            midi::watch(app.handle().clone());
            let path = match app.state::<AppState>().engine() {
                Ok(engine) => engine.project_path(),
                Err(_) => spicylab_engine::default_project_path(),
            };
            apply_title(app.handle(), &path);
            if let Some(window) = app.get_webview_window("main") {
                match size_arg(&std::env::args().collect::<Vec<_>>()) {
                    Some((width, height)) => {
                        // --window-size is the proof path: take it as given.
                        let _ = window.unmaximize();
                        let _ = window.set_size(tauri::LogicalSize::new(width, height));
                    }
                    None => restore_window(app.handle(), &window),
                }
                let handle = app.handle().clone();
                // A proof launch sizes the window on purpose; that size must not
                // become the size he gets next time he opens the app.
                let proof_size = size_arg(&std::env::args().collect::<Vec<_>>()).is_some();
                let last_saved = std::sync::Arc::new(std::sync::Mutex::new(
                    std::time::Instant::now() - std::time::Duration::from_secs(5),
                ));
                window.on_window_event(move |event| {
                    if proof_size {
                        return;
                    }
                    match event {
                    tauri::WindowEvent::Resized(_) | tauri::WindowEvent::Moved(_) => {
                        // Remember the shape while he works, at most twice a second.
                        let mut last = last_saved.lock().unwrap();
                        if last.elapsed() >= std::time::Duration::from_millis(500) {
                            *last = std::time::Instant::now();
                            save_window_state(&handle);
                        }
                    }
                    tauri::WindowEvent::CloseRequested { .. } => save_window_state(&handle),
                    _ => {}
                    }
                });
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            engine_status,
            transport_state,
            transport_play,
            transport_pause,
            transport_stop,
            seek,
            set_tempo,
            set_metronome,
            set_test_tone,
            project_load,
            project_save,
            project_save_packed,
            pick_project_file,
            pick_cover_image,
            pick_open_project,
            project_path,
            project_open,
            project_open_failure,
            project_recover_backup,
            project_dismiss_failure,
            project_save_as,
            project_new,
            pick_new_project,
            import_audio,
            save_edited_audio,
            list_samples,
            pick_audio_file,
            pick_export_path,
            export_audio,
            track_freeze,
            export_stems,
            midi_import,
            midi_export,
            mixer_state,
            vst_scan,
            vst_scan_report,
            vst_add_folder,
            vst_add,
            vst_remove,
            vst_info,
            vst_params,
            vst_set_param,
            vst_set_enabled,
            input_info,
            list_input_devices,
            list_output_devices,
            audio_notice,
            save_audio_settings,
            set_input_device,
            record_start,
            record_stop,
            cancel_count_in,
            update_apply,
            open_release_page,
            note_on,
            note_off,
            note_on_vel,
            midi::midi_ports,
            midi::midi_connect,
            midi::midi_disconnect,
            set_master_gain,
            set_loop,
            loop_region,
            launch_tab,
            launch_zoom_demo,
            launch_octave_demo,
            launch_record_demo,
            launch_about,
            launch_history_demo,
            launch_export
        ])
        .run(tauri::generate_context!())
        .expect("error while running the SpicyLab window");
}
