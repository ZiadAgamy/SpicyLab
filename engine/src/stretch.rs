//! Time stretching.
//!
//! `wsola` changes how long a sound lasts without moving its pitch, which is
//! what a clip needs when it is stretched to fit a tempo or dragged longer.
//! It works in overlapping grains: a grain is copied from the input, the next
//! grain is searched for within a small window so it lines up with what was
//! already written, and the two are cross-faded. That search is what keeps a
//! repeated waveform (a drum hit, a held note) from smearing.
//!
//! A ratio above 1 makes the sound longer, below 1 shorter.

use std::f32::consts::TAU;

pub fn wsola(input: &[f32], ratio: f32, sample_rate: f32) -> Vec<f32> {
    let ratio = ratio.clamp(0.1, 10.0);
    if (ratio - 1.0).abs() < 0.001 || input.len() < 64 {
        return input.to_vec();
    }
    // 50 ms grains, half-overlapped, with a 10 ms alignment search.
    let frame = ((sample_rate * 0.05) as usize).max(64);
    let hop_out = frame / 2;
    let hop_in = ((hop_out as f32) / ratio).max(1.0) as usize;
    let search = ((sample_rate * 0.01) as usize).max(1);
    let window: Vec<f32> = (0..frame)
        .map(|index| 0.5 - 0.5 * (TAU * index as f32 / frame as f32).cos())
        .collect();

    let expected = (input.len() as f32 * ratio) as usize + frame;
    let mut out = vec![0.0f32; expected];
    let mut in_pos = 0usize;
    let mut out_pos = 0usize;
    let mut tail: Vec<f32> = Vec::new();

    while in_pos + frame + search < input.len() && out_pos + frame <= out.len() {
        // Pick the start that best continues the previous grain.
        let mut best = in_pos;
        if tail.len() == hop_out {
            let mut best_score = f32::MIN;
            for shift in 0..=search * 2 {
                let candidate = in_pos.saturating_sub(search) + shift;
                if candidate + hop_out >= input.len() {
                    break;
                }
                let score: f32 = tail
                    .iter()
                    .zip(input[candidate..candidate + hop_out].iter())
                    .map(|(a, b)| a * b)
                    .sum();
                if score > best_score {
                    best_score = score;
                    best = candidate;
                }
            }
        }
        for index in 0..frame {
            out[out_pos + index] += input[best + index] * window[index];
        }
        // Keep the input just past this grain as the reference for the next one.
        let tail_start = best + hop_out;
        let tail_end = (tail_start + hop_out).min(input.len());
        tail = input[tail_start..tail_end].to_vec();
        in_pos = best + hop_in;
        out_pos += hop_out;
    }

    let wanted = (input.len() as f32 * ratio) as usize;
    out.truncate(wanted.min(out.len()));
    out
}
