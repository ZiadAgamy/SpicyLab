//! Writing a rendered mix to a file, one encoder per format.

use crate::Rendered;
use std::io::Write;
use std::path::Path;

pub struct ExportReport {
    pub path: String,
    pub bytes: u64,
    pub seconds: f64,
    pub sample_rate: u32,
}

/// Encode a finished render. `format` is one of: wav, flac, mp3, ogg, opus, m4a.
pub fn encode(
    rendered: &Rendered,
    path: &Path,
    format: &str,
    bit_depth: u32,
    bitrate_kbps: u32,
) -> Result<ExportReport, String> {
    match format {
        "wav" => write_wav(rendered, path, bit_depth)?,
        "mp3" => write_mp3(rendered, path, bitrate_kbps)?,
        "flac" => write_flac(rendered, path, bit_depth)?,
        other => return Err(format!("{other} export is not wired up yet")),
    }
    let bytes = std::fs::metadata(path).map(|m| m.len()).unwrap_or(0);
    Ok(ExportReport {
        path: path.display().to_string(),
        bytes,
        seconds: rendered.seconds,
        sample_rate: rendered.sample_rate,
    })
}

/// Stereo WAV: 16 or 24 bit PCM, or 32 bit float.
fn write_wav(rendered: &Rendered, path: &Path, bit_depth: u32) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| format!("cannot create {}: {e}", parent.display()))?;
    }
    let channels: u16 = 2;
    let rate = rendered.sample_rate;
    let frames = (rendered.samples.len() / 2) as u32;
    let (bits, format_tag): (u16, u16) = match bit_depth {
        16 => (16, 1),
        24 => (24, 1),
        _ => (32, 3),
    };
    let bytes_per_sample = (bits / 8) as u32;
    let data_len = frames * channels as u32 * bytes_per_sample;
    let mut file = std::fs::File::create(path).map_err(|e| format!("cannot write {}: {e}", path.display()))?;
    let mut header = Vec::with_capacity(44);
    header.extend_from_slice(b"RIFF");
    header.extend_from_slice(&(36 + data_len).to_le_bytes());
    header.extend_from_slice(b"WAVEfmt ");
    header.extend_from_slice(&16u32.to_le_bytes());
    header.extend_from_slice(&format_tag.to_le_bytes());
    header.extend_from_slice(&channels.to_le_bytes());
    header.extend_from_slice(&rate.to_le_bytes());
    header.extend_from_slice(&(rate * channels as u32 * bytes_per_sample).to_le_bytes());
    header.extend_from_slice(&((channels * bytes_per_sample as u16) as u16).to_le_bytes());
    header.extend_from_slice(&bits.to_le_bytes());
    header.extend_from_slice(b"data");
    header.extend_from_slice(&data_len.to_le_bytes());
    file.write_all(&header).map_err(|e| e.to_string())?;

    let mut body = Vec::with_capacity(data_len as usize);
    for sample in &rendered.samples {
        let value = sample.clamp(-1.0, 1.0);
        match bits {
            16 => {
                let v = (value * 32767.0) as i16;
                body.extend_from_slice(&v.to_le_bytes());
            }
            24 => {
                let v = (value * 8_388_607.0) as i32;
                body.extend_from_slice(&v.to_le_bytes()[..3]);
            }
            _ => body.extend_from_slice(&value.to_le_bytes()),
        }
    }
    file.write_all(&body).map_err(|e| e.to_string())?;
    Ok(())
}

fn write_mp3(rendered: &Rendered, path: &Path, bitrate_kbps: u32) -> Result<(), String> {
    use mp3lame_encoder::{Bitrate, Builder, FlushNoGap, InterleavedPcm, Mode, Quality};
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| format!("cannot create {}: {e}", parent.display()))?;
    }
    let bitrate = match bitrate_kbps {
        128 => Bitrate::Kbps128,
        160 => Bitrate::Kbps160,
        192 => Bitrate::Kbps192,
        256 => Bitrate::Kbps256,
        320 => Bitrate::Kbps320,
        other => return Err(format!("{other} kbps is not offered for MP3")),
    };
    let mut builder = Builder::new().ok_or("could not start the MP3 encoder")?;
    builder.set_num_channels(2).map_err(|e| format!("{e:?}"))?;
    builder
        .set_sample_rate(rendered.sample_rate)
        .map_err(|e| format!("{e:?}"))?;
    builder.set_brate(bitrate).map_err(|e| format!("{e:?}"))?;
    builder.set_mode(Mode::JointStereo).map_err(|e| format!("{e:?}"))?;
    builder.set_quality(Quality::Best).map_err(|e| format!("{e:?}"))?;
    let mut encoder = builder.build().map_err(|e| format!("{e:?}"))?;

    let mut pcm: Vec<i16> = Vec::with_capacity(rendered.samples.len());
    for sample in &rendered.samples {
        pcm.push((sample.clamp(-1.0, 1.0) * 32767.0) as i16);
    }
    let mut out = vec![
        std::mem::MaybeUninit::<u8>::uninit();
        mp3lame_encoder::max_required_buffer_size(pcm.len() / 2)
    ];
    let produced = encoder
        .encode(InterleavedPcm(&pcm), &mut out)
        .map_err(|e| format!("{e:?}"))?;
    let mut tail = vec![
        std::mem::MaybeUninit::<u8>::uninit();
        mp3lame_encoder::max_required_buffer_size(1152)
    ];
    let flushed = encoder.flush::<FlushNoGap>(&mut tail).unwrap_or(0);
    let mut bytes = unsafe {
        std::slice::from_raw_parts(out.as_ptr() as *const u8, produced).to_vec()
    };
    bytes.extend_from_slice(unsafe {
        std::slice::from_raw_parts(tail.as_ptr() as *const u8, flushed)
    });
    std::fs::write(path, &bytes).map_err(|e| format!("cannot write {}: {e}", path.display()))?;
    Ok(())
}

/// FLAC through `flacenc`: lossless, 16 or 24 bit.
fn write_flac(rendered: &Rendered, path: &Path, bit_depth: u32) -> Result<(), String> {
    use flacenc::component::BitRepr;
    use flacenc::error::Verify;
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)
            .map_err(|e| format!("cannot create {}: {e}", parent.display()))?;
    }
    let bits = if bit_depth == 16 { 16 } else { 24 };
    let scale = if bits == 16 { 32_767.0f32 } else { 8_388_607.0f32 };
    let interleaved: Vec<i32> = rendered
        .samples
        .iter()
        .map(|s| (s.clamp(-1.0, 1.0) * scale) as i32)
        .collect();
    let config = flacenc::config::Encoder::default()
        .into_verified()
        .map_err(|e| format!("flac config: {e:?}"))?;
    let source = flacenc::source::MemSource::from_samples(
        &interleaved,
        2,
        bits as usize,
        rendered.sample_rate as usize,
    );
    let stream = flacenc::encode_with_fixed_block_size(&config, source, 4096)
        .map_err(|e| format!("flac encode: {e:?}"))?;
    let mut sink = flacenc::bitsink::ByteSink::new();
    stream
        .write(&mut sink)
        .map_err(|e| format!("flac write: {e:?}"))?;
    std::fs::write(path, sink.as_slice()).map_err(|e| format!("cannot write {}: {e}", path.display()))?;
    Ok(())
}
