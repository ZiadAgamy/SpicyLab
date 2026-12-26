use std::path::Path;
use vst3_host::midi::MidiChannel;
use vst3_host::prelude::*;

fn wav_write(path: &str, chans: &[Vec<f32>], rate: u32) {
    let n = chans[0].len();
    let nc = chans.len() as u16;
    let mut out = Vec::new();
    out.extend_from_slice(b"RIFF");
    let data_len = (n * nc as usize * 2) as u32;
    out.extend_from_slice(&(36 + data_len).to_le_bytes());
    out.extend_from_slice(b"WAVEfmt ");
    out.extend_from_slice(&16u32.to_le_bytes());
    out.extend_from_slice(&1u16.to_le_bytes());
    out.extend_from_slice(&nc.to_le_bytes());
    out.extend_from_slice(&rate.to_le_bytes());
    out.extend_from_slice(&(rate * nc as u32 * 2).to_le_bytes());
    out.extend_from_slice(&(nc * 2).to_le_bytes());
    out.extend_from_slice(&16u16.to_le_bytes());
    out.extend_from_slice(b"data");
    out.extend_from_slice(&data_len.to_le_bytes());
    for i in 0..n {
        for c in 0..nc as usize {
            let s = chans[c][i].clamp(-1.0, 1.0);
            out.extend_from_slice(&((s * 32767.0) as i16).to_le_bytes());
        }
    }
    std::fs::write(path, out).unwrap();
}

fn try_plugin(path: &str, note: u8, seconds: f32) {
    println!("\n===== {path}");
    if !Path::new(path).exists() {
        println!("missing");
        return;
    }
    let sr = 44100.0;
    let block = 512usize;
    let mut host = match Vst3Host::builder()
        .sample_rate(sr)
        .block_size(block)
        .input_channels(2)
        .output_channels(2)
        .build()
    {
        Ok(h) => h,
        Err(e) => { println!("host build failed: {e}"); return; }
    };
    let mut plugin = match host.load_plugin(path) {
        Ok(p) => p,
        Err(e) => { println!("load failed: {e}"); return; }
    };
    let info = plugin.info().clone();
    println!("name={} vendor={} version={} category={:?}", info.name, info.vendor, info.version, info.category);
    println!("latency={} samples  tail={} samples", plugin.latency_samples(), plugin.tail_samples());
    let params = plugin.get_parameters().unwrap_or_default();
    println!("parameters={}", params.len());
    for p in params.iter().take(6) {
        println!("  param id={} name={} unit={} default={}", p.id, p.name, p.unit, p.default);
    }
    if let Err(e) = plugin.start_processing() { println!("start failed: {e}"); return; }
    let mut bufs = AudioBuffers::new(2, 2, block, sr);
    let srf = sr as f32;
    let total = (seconds * srf) as usize;
    let mut out_l: Vec<f32> = Vec::with_capacity(total);
    let mut out_r: Vec<f32> = Vec::with_capacity(total);
    let mut sent = false;
    let mut done = 0usize;
    while done < total {
        let n = block.min(total - done);
        bufs.block_size = n;
        bufs.clear();
        // feed a quiet test tone into the inputs so effects have signal
        for i in 0..n {
            let t = (done + i) as f32 / srf;
            let v = (t * 2.0 * std::f32::consts::PI * 220.0).sin() * 0.2;
            for c in 0..2 { bufs.inputs[c][i] = v; }
        }
        if !sent && done == 0 {
            if let Err(e) = plugin.send_midi_note(note, 100, MidiChannel::Ch1) { println!("note failed: {e}"); }
            sent = true;
        }
        if let Err(e) = plugin.process_audio(&mut bufs) {
            println!("process failed at {done}: {e}");
            break;
        }
        out_l.extend_from_slice(&bufs.outputs[0][..n]);
        out_r.extend_from_slice(&bufs.outputs[1][..n]);
        done += n;
    }
    let _ = plugin.stop_processing();
    let rms = (out_l.iter().map(|v| v * v).sum::<f32>() / out_l.len() as f32).sqrt();
    let peak = out_l.iter().fold(0.0f32, |a, b| a.max(b.abs()));
    println!("rendered {} samples  rms={:.5}  peak={:.4}", out_l.len(), rms, peak);
    let name = Path::new(path).file_stem().unwrap().to_string_lossy().replace(' ', "_");
    wav_write(&format!("/tmp/vst-{name}.wav"), &[out_l, out_r], sr as u32);
}

fn main() {
    println!("== discovery");
    match vst3_host::simple::discover_plugins() {
        Ok(list) => {
            println!("found {}", list.len());
            for p in &list { println!("  {} | {} | {}", p.name, p.vendor, p.path.display()); }
        }
        Err(e) => println!("discovery failed: {e}"),
    }
    let home = std::env::var("HOME").unwrap_or_default();
    try_plugin(&format!("{home}/.vst3/ChowKick.vst3"), 36, 1.0);
    try_plugin(&format!("{home}/.vst3/Surge XT Effects.vst3"), 0, 1.0);
    try_plugin(&format!("{home}/.vst3/Surge XT.vst3"), 60, 1.0);
}
