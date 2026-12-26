//! Runs every built-in effect over a real audio file and reports what each one
//! did to the signal.
//!
//! This is the check that the effects are not just wired up but actually
//! processing: each effect gets a strong setting, the file goes through the
//! chain, and the tool prints the RMS before and after plus the largest sample
//! change. It writes the processed file next to the input so it can be listened
//! to or measured with another tool.
//!
//! Usage:
//!   cargo run --release --example fxcheck -- path/to/sound.wav [/tmp/out-dir]

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use spicylab_engine::fx::{build_fx, FxChain};
use spicylab_engine::project::{read_wav_f32, write_wav_f32, FxSlot};

fn rms(samples: &[f32]) -> f32 {
    if samples.is_empty() {
        return 0.0;
    }
    (samples.iter().map(|s| s * s).sum::<f32>() / samples.len() as f32).sqrt()
}

fn peak(samples: &[f32]) -> f32 {
    samples.iter().fold(0.0f32, |acc, s| acc.max(s.abs()))
}

/// Settings strong enough that each effect visibly changes the signal.
fn params_for(kind: &str) -> BTreeMap<String, f32> {
    let mut p = BTreeMap::new();
    match kind {
        "filter" => {
            p.insert("type".into(), 0.0);
            p.insert("cutoff_hz".into(), 800.0);
            p.insert("resonance".into(), 1.2);
            p.insert("mix".into(), 1.0);
        }
        "eq" => {
            p.insert("low_db".into(), 9.0);
            p.insert("low_hz".into(), 120.0);
            p.insert("mid_db".into(), -9.0);
            p.insert("mid_hz".into(), 1000.0);
            p.insert("high_db".into(), 6.0);
            p.insert("high_hz".into(), 6000.0);
        }
        "comp" => {
            p.insert("threshold_db".into(), -30.0);
            p.insert("ratio".into(), 8.0);
            p.insert("attack_ms".into(), 5.0);
            p.insert("release_ms".into(), 100.0);
            p.insert("makeup_db".into(), 6.0);
        }
        "dist" => {
            p.insert("drive".into(), 20.0);
            p.insert("tone_hz".into(), 3000.0);
            p.insert("mix".into(), 1.0);
            p.insert("output_db".into(), 0.0);
        }
        "sat" => {
            p.insert("drive".into(), 12.0);
            p.insert("mix".into(), 1.0);
            p.insert("output_db".into(), 0.0);
        }
        "crush" => {
            p.insert("bits".into(), 4.0);
            p.insert("downsample".into(), 6.0);
            p.insert("mix".into(), 1.0);
        }
        "chorus" => {
            p.insert("rate_hz".into(), 1.5);
            p.insert("depth".into(), 0.8);
            p.insert("mix".into(), 0.8);
            p.insert("delay_ms".into(), 14.0);
        }
        "delay" => {
            p.insert("time_ms".into(), 180.0);
            p.insert("feedback".into(), 0.6);
            p.insert("mix".into(), 0.7);
            p.insert("tone_hz".into(), 5000.0);
        }
        "reverb" => {
            p.insert("decay".into(), 0.85);
            p.insert("damp".into(), 0.4);
            p.insert("mix".into(), 0.8);
            p.insert("predelay_ms".into(), 15.0);
        }
        "trem" => {
            p.insert("rate_hz".into(), 6.0);
            p.insert("depth".into(), 0.9);
            p.insert("shape".into(), 0.0);
        }
        "limiter" => {
            // Below the file's own peak, so the limiter has something to hold.
            p.insert("ceiling_db".into(), -20.0);
            p.insert("release_ms".into(), 60.0);
        }
        _ => {}
    }
    p
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if args.is_empty() {
        eprintln!("usage: fxcheck <input.wav> [output-dir]");
        std::process::exit(2);
    }
    let input = PathBuf::from(&args[0]);
    let out_dir = PathBuf::from(args.get(1).cloned().unwrap_or_else(|| "/tmp".to_string()));
    let (samples, rate) = match read_wav_f32(&input) {
        Ok(read) => read,
        Err(error) => {
            eprintln!("cannot read {}: {error}", input.display());
            std::process::exit(1);
        }
    };
    println!(
        "input {} · {} samples · {rate} Hz · rms {:.4} · peak {:.4}",
        input.display(),
        samples.len(),
        rms(&samples),
        peak(&samples)
    );

    let kinds = [
        "filter", "eq", "comp", "dist", "sat", "crush", "chorus", "delay", "reverb", "trem",
        "limiter",
    ];
    let mut failures = 0;
    for kind in kinds {
        let slot = FxSlot {
            kind: kind.to_string(),
            enabled: true,
            params: params_for(kind),
        };
        let set = build_fx(&[slot]);
        let mut chain = FxChain::new(rate as f32);
        let mut out = Vec::with_capacity(samples.len());
        for sample in &samples {
            out.push(chain.process(*sample, &set));
        }
        let changed = out
            .iter()
            .zip(samples.iter())
            .map(|(a, b)| (a - b).abs())
            .fold(0.0f32, f32::max);
        let finite = out.iter().all(|value| value.is_finite());
        let path = out_dir.join(format!("fx-{kind}.wav"));
        if let Err(error) = write_wav_f32(&Path::new(&path), rate, &out) {
            eprintln!("cannot write {}: {error}", path.display());
            failures += 1;
        }
        println!(
            "{kind:8} rms {:.4} -> {:.4} · peak {:.4} -> {:.4} · max sample change {:.4} · {}",
            rms(&samples),
            rms(&out),
            peak(&samples),
            peak(&out),
            changed,
            if finite { "finite" } else { "NOT FINITE" }
        );
        if changed < 0.001 || !finite {
            failures += 1;
        }
    }
    // Two effects at once, in chain order: heavy distortion pushes the signal
    // far past the ceiling, and the limiter that follows has to hold it there.
    let chain_slots = vec![
        FxSlot {
            kind: "dist".to_string(),
            enabled: true,
            params: params_for("dist"),
        },
        FxSlot {
            kind: "limiter".to_string(),
            enabled: true,
            params: {
                let mut p = params_for("limiter");
                p.insert("ceiling_db".into(), -12.0);
                p
            },
        },
    ];
    let set = build_fx(&chain_slots);
    let mut chain = FxChain::new(rate as f32);
    let mut out = Vec::with_capacity(samples.len());
    for sample in &samples {
        out.push(chain.process(*sample, &set));
    }
    let ceiling = 10f32.powf(-12.0 / 20.0);
    println!(
        "chain    dist -> limiter · peak {:.4} · ceiling {:.4} · {}",
        peak(&out),
        ceiling,
        if peak(&out) <= ceiling + 0.02 {
            "held"
        } else {
            "OVER THE CEILING"
        }
    );
    if peak(&out) > ceiling + 0.02 {
        failures += 1;
    }

    if failures > 0 {
        eprintln!("{failures} effect(s) did not change the signal");
        std::process::exit(1);
    }
    println!("all effects changed the signal");
}
