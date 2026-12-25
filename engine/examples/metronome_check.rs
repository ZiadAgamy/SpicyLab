//! Checks the click track through the real callback: turn the metronome on,
//! play, and watch the master peak for transients.
//!
//!   SPICYLAB_ALSA_CONF=$PWD/engine/alsa/headless-null.conf \
//!     cargo run --release -p spicylab-engine --example metronome_check -- 120 2.0

use std::time::Duration;

fn main() {
    let mut args = std::env::args().skip(1);
    let bpm: f64 = args.next().and_then(|a| a.parse().ok()).unwrap_or(120.0);
    let seconds: f64 = args.next().and_then(|a| a.parse().ok()).unwrap_or(2.0);

    let engine = spicylab_engine::start().expect("engine start");
    engine.set_tempo(bpm);
    engine.set_metronome(true);
    engine.play();

    let mut peak_max = 0.0f32;
    let mut clicks = 0;
    let mut quiet = true;
    let steps = (seconds * 100.0) as usize;
    for _ in 0..steps {
        std::thread::sleep(Duration::from_millis(10));
        let peak = engine.state().peak;
        if peak > peak_max {
            peak_max = peak;
        }
        if peak > 0.05 && quiet {
            clicks += 1;
            quiet = false;
        } else if peak < 0.01 {
            quiet = true;
        }
    }
    engine.stop();
    let expected = (seconds * bpm / 60.0).round() as i32;
    println!(
        "metronome: {bpm} bpm for {seconds} s · peak {peak_max:.3} · transients {clicks} (expected about {expected})"
    );
}
