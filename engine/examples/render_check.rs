//! Renders a project offline through the same mixer the app plays through, and
//! reports what came out. Dev tool, not shipped.
//!
//!   SPICYLAB_ALSA_CONF=$PWD/engine/alsa/headless-null.conf \
//!     cargo run --release -p spicylab-engine --example render_check -- <project.spicy>

fn main() {
    let path = std::env::args().nth(1);
    let engine = spicylab_engine::start().expect("engine start");
    let project = match &path {
        Some(p) => engine.open_project(p).expect("open project"),
        None => engine.load_project().expect("load project"),
    };
    let end = project
        .clips
        .iter()
        .map(|c| c.start_beat + c.duration_sec * project.tempo / 60.0)
        .fold(0.0f64, f64::max);
    let started = std::time::Instant::now();
    let rendered = engine.render(&project, end).expect("render");
    let peak = rendered.samples.iter().fold(0.0f32, |acc, s| acc.max(s.abs()));
    println!(
        "render: {} clips · {:.2} s at {} Hz · {} frames · peak {:.3} · took {:?}",
        project.clips.len(),
        rendered.seconds,
        rendered.sample_rate,
        rendered.samples.len() / 2,
        peak,
        started.elapsed()
    );
}
