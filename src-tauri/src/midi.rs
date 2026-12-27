//! Hardware MIDI input: the machine's sequencer ports, one open connection,
//! and the notes it plays. When the machine has no sequencer at all the
//! listing says so instead of pretending.
use std::collections::HashSet;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use midir::{MidiInput, MidiInputConnection};
use tauri::{AppHandle, Emitter, Manager, State};

const NO_SEQUENCER: &str = "no MIDI sequencer on this machine";

/// One note as the window receives it: note number, velocity 0-127, on or off.
#[derive(Clone, serde::Serialize)]
pub struct NotePayload {
    note: u8,
    velocity: u8,
    on: bool,
}

pub struct MidiState {
    conn: Mutex<Option<MidiInputConnection<()>>>,
    port: Mutex<Option<String>>,
    held: Arc<Mutex<HashSet<u8>>>,
}

impl MidiState {
    pub fn new() -> Self {
        Self {
            conn: Mutex::new(None),
            port: Mutex::new(None),
            held: Arc::new(Mutex::new(HashSet::new())),
        }
    }
}

fn ports_now() -> Result<Vec<String>, String> {
    let input = MidiInput::new("SpicyLab").map_err(|_| NO_SEQUENCER.to_string())?;
    let ports = input.ports();
    Ok(ports
        .iter()
        .filter_map(|port| input.port_name(port).ok())
        .collect())
}

/// Every MIDI input port the machine offers right now.
#[tauri::command]
pub fn midi_ports() -> Result<Vec<String>, String> {
    ports_now()
}

fn release_all(app: &AppHandle, held: &Arc<Mutex<HashSet<u8>>>) {
    if let Ok(mut held) = held.lock() {
        for note in held.drain() {
            let _ = app.emit(
                "midi-note",
                NotePayload {
                    note,
                    velocity: 0,
                    on: false,
                },
            );
        }
    }
}

/// Listen to one device. Notes arrive in the window as `midi-note` events.
#[tauri::command]
pub fn midi_connect(
    app: AppHandle,
    state: State<'_, MidiState>,
    port: String,
) -> Result<String, String> {
    let mut input = MidiInput::new("SpicyLab").map_err(|_| NO_SEQUENCER.to_string())?;
    let target = input
        .ports()
        .into_iter()
        .find(|candidate| input.port_name(candidate).ok().as_deref() == Some(port.as_str()))
        .ok_or_else(|| format!("{port} is not there any more"))?;
    let held = state.held.clone();
    let to_window = app.clone();
    let connection = input
        .connect(
            &target,
            "spicylab-in",
            move |_stamp, message, _| {
                if message.is_empty() {
                    return;
                }
                let status = message[0] & 0xF0;
                let note = *message.get(1).unwrap_or(&0);
                let velocity = *message.get(2).unwrap_or(&0);
                match status {
                    0x90 if velocity > 0 => {
                        if let Ok(mut held) = held.lock() {
                            held.insert(note);
                        }
                        let _ = to_window.emit(
                            "midi-note",
                            NotePayload {
                                note,
                                velocity,
                                on: true,
                            },
                        );
                    }
                    0x80 | 0x90 => {
                        if let Ok(mut held) = held.lock() {
                            held.remove(&note);
                        }
                        let _ = to_window.emit(
                            "midi-note",
                            NotePayload {
                                note,
                                velocity,
                                on: false,
                            },
                        );
                    }
                    // all notes off, and all sound off
                    0xB0 if note == 123 || note == 120 => {
                        release_all(&to_window, &held);
                    }
                    _ => {}
                }
            },
            (),
        )
        .map_err(|error| format!("{port}: {error}"))?;
    // Dropping the previous connection stops the previous device.
    *state.conn.lock().unwrap() = Some(connection);
    *state.port.lock().unwrap() = Some(port.clone());
    Ok(port)
}

/// Stop listening, and let go of every note the device was holding.
#[tauri::command]
pub fn midi_disconnect(app: AppHandle, state: State<'_, MidiState>) -> Result<(), String> {
    *state.conn.lock().unwrap() = None;
    *state.port.lock().unwrap() = None;
    release_all(&app, &state.held);
    Ok(())
}

/// Watch for devices appearing and disappearing, and say so in the window.
pub fn watch(app: AppHandle) {
    std::thread::spawn(move || {
        let mut last: Vec<String> = Vec::new();
        loop {
            std::thread::sleep(Duration::from_secs(2));
            let now = ports_now().unwrap_or_default();
            if now == last {
                continue;
            }
            last = now.clone();
            let _ = app.emit("midi-ports", now.clone());
            let state = app.state::<MidiState>();
            let open = state.port.lock().unwrap().clone();
            if let Some(name) = open {
                if !now.contains(&name) {
                    // The device was unplugged: drop the connection and let go
                    // of anything it was holding, so nothing hangs.
                    *state.conn.lock().unwrap() = None;
                    *state.port.lock().unwrap() = None;
                    release_all(&app, &state.held);
                    let _ = app.emit("midi-lost", name);
                }
            }
        }
    });
}
