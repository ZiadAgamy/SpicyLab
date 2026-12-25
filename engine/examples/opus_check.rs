//! Encodes a known tone through the real export path, so the Opus output can be
//! checked for level, duration and bitrate rather than assumed. Dev tool.
//!
//!   cargo run --release -p spicylab-engine --example opus_check -- /tmp/opus-check

use spicylab_engine::Rendered;
use std::path::PathBuf;

fn main() {
    let dir = PathBuf::from(
        std::env::args()
            .nth(1)
            .unwrap_or_else(|| "/tmp/opus-check".to_string()),
    );
    std::fs::create_dir_all(&dir).expect("output dir");

    // Two seconds of a stereo 440 Hz tone at -6 dBFS, at the device rate.
    let rate = 44_100u32;
    let seconds = 2.0f64;
    let frames = (rate as f64 * seconds) as usize;
    let mut samples = Vec::with_capacity(frames * 2);
    for frame in 0..frames {
        let t = frame as f64 / rate as f64;
        let value = (0.5 * (2.0 * std::f64::consts::PI * 440.0 * t).sin()) as f32;
        samples.push(value);
        samples.push(value * 0.5);
    }
    let rendered = Rendered {
        samples,
        sample_rate: rate,
        seconds,
    };

    for (format, kbps, name) in [
        ("wav", 0u32, "tone.wav"),
        ("opus", 64, "tone-64k.opus"),
        ("opus", 192, "tone-192k.opus"),
        ("ogg", 192, "tone.ogg"),
    ] {
        let path = dir.join(name);
        match spicylab_engine::export::encode(&rendered, &path, format, 24, kbps) {
            Ok(report) => {
                let kbps_actual = if report.seconds > 0.0 {
                    (report.bytes as f64 * 8.0) / report.seconds / 1000.0
                } else {
                    0.0
                };
                println!(
                    "{format} {kbps}k: {} bytes, {:.3} s, {:.1} kbit/s, {}",
                    report.bytes, report.seconds, kbps_actual, report.path
                );
            }
            Err(error) => println!("{format} {kbps}k failed: {error}"),
        }
    }
}
