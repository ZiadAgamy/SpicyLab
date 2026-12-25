//! Headless check of the capture path: open the engine, record for a moment,
//! write the take and report what came back. Dev tool, not shipped.
//!
//!   SPICYLAB_ALSA_CONF=$PWD/engine/alsa/headless-null.conf \
//!     cargo run --release --example record_smoke -- 1.0
//!
//! The env var is needed here: Engine::new() probes the system default by
//! re-running its own executable, which only the app binary answers.

use std::time::Duration;

fn main() {
    let seconds: f64 = std::env::args()
        .nth(1)
        .and_then(|a| a.parse().ok())
        .unwrap_or(1.0);

    let engine = spicylab_engine::start().expect("engine start");
    match engine.input_info() {
        Some(info) => println!(
            "input: {} · {} ch · {} Hz",
            info.device, info.channels, info.sample_rate
        ),
        None => {
            println!("input: none (this machine has no capture device)");
            return;
        }
    }

    engine.record_start("smoke-track").expect("record start");
    std::thread::sleep(Duration::from_secs_f64(seconds));
    match engine.record_stop() {
        Ok(take) => {
            let bytes = std::fs::metadata(&take.path).map(|m| m.len()).unwrap_or(0);
            let (samples, rate) = spicylab_engine::project::read_wav_f32(
                std::path::Path::new(&take.path),
            )
            .expect("read back the take");
            let peak = samples.iter().fold(0.0f32, |acc, s| acc.max(s.abs()));
            println!(
                "take: {} · {:.2} s · {} Hz · {} bytes · {} samples · peak {:.4} · start beat {:.3}",
                take.name,
                take.duration_sec,
                rate,
                bytes,
                samples.len(),
                peak,
                take.start_beat
            );
        }
        Err(error) => println!("record stop failed: {error}"),
    }
    engine.stop();
}
