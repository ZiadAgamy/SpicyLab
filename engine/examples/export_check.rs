//! Exports a real project through the same path the app uses and reports what
//! landed on disk. Dev tool, not shipped.
//!
//!   SPICYLAB_ALSA_CONF=$PWD/engine/alsa/headless-null.conf \
//!     cargo run --release -p spicylab-engine --example export_check -- <project.spicy> /tmp/out

use std::path::PathBuf;

fn main() {
    let mut args = std::env::args().skip(1);
    let project_path = args.next();
    let dir = PathBuf::from(args.next().unwrap_or_else(|| "/tmp".to_string()));
    let engine = spicylab_engine::start().expect("engine start");
    let project = match &project_path {
        Some(p) => engine.open_project(p).expect("open project"),
        None => engine.load_project().expect("load project"),
    };
    let end = project
        .clips
        .iter()
        .map(|c| c.start_beat + c.duration_sec * project.tempo / 60.0)
        .fold(0.0f64, f64::max)
        .max(4.0);
    let started = std::time::Instant::now();
    let rendered = engine.render(&project, end).expect("render");
    println!("render took {:?}", started.elapsed());

    for (format, depth, kbps, name) in [
        ("wav", 24u32, 0u32, "spicylab-export.wav"),
        ("mp3", 0, 320, "spicylab-export.mp3"),
        ("flac", 24, 0, "spicylab-export.flac"),
        ("m4a", 0, 192, "spicylab-export.m4a"),
        ("ogg", 0, 192, "spicylab-export.ogg"),
        ("opus", 0, 192, "spicylab-export.opus"),
    ] {
        let path = dir.join(name);
        match spicylab_engine::export::encode(&rendered, &path, format, depth, kbps) {
            Ok(report) => println!(
                "{format}: {} bytes · {:.2} s · {} Hz · {}",
                report.bytes, report.seconds, report.sample_rate, report.path
            ),
            Err(e) => println!("{format}: failed: {e}"),
        }
    }
}
