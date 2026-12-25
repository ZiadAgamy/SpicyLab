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
        "m4a" => write_m4a(rendered, path, bitrate_kbps)?,
        "ogg" => write_ogg(rendered, path, bitrate_kbps)?,
        "opus" => crate::opus_out::write_opus(rendered, path, bitrate_kbps)?,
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

/// AAC-LC through FDK, wrapped in an MP4 container so the file is a normal M4A.
fn write_m4a(rendered: &Rendered, path: &Path, bitrate_kbps: u32) -> Result<(), String> {
    use fdk_aac::enc::{AudioObjectType, BitRate, ChannelMode, Encoder, EncoderParams, Transport};
    use mp4::{AacConfig, MediaConfig, Mp4Config, Mp4Sample, Mp4Writer, TrackConfig, TrackType};
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)
            .map_err(|e| format!("cannot create {}: {e}", parent.display()))?;
    }
    let bit_rate = bitrate_kbps.clamp(64, 320) * 1000;
    let params = EncoderParams {
        bit_rate: BitRate::Cbr(bit_rate),
        sample_rate: rendered.sample_rate,
        transport: Transport::Raw,
        channels: ChannelMode::Stereo,
        audio_object_type: AudioObjectType::Mpeg4LowComplexity,
    };
    let encoder = Encoder::new(params).map_err(|e| format!("aac encoder: {e:?}"))?;
    let mut pcm: Vec<i16> = Vec::with_capacity(rendered.samples.len());
    for sample in &rendered.samples {
        pcm.push((sample.clamp(-1.0, 1.0) * 32767.0) as i16);
    }
    let mut scratch = vec![0u8; 32768];
    let mut frames: Vec<Vec<u8>> = Vec::new();
    for chunk in pcm.chunks(2048) {
        match encoder.encode(chunk, &mut scratch) {
            Ok(info) if info.output_size > 0 => frames.push(scratch[..info.output_size].to_vec()),
            Ok(_) => {}
            Err(e) => return Err(format!("aac encode: {e:?}")),
        }
    }
    let file = std::fs::File::create(path)
        .map_err(|e| format!("cannot write {}: {e}", path.display()))?;
    let config = Mp4Config {
        major_brand: str::parse("isom").map_err(|e| format!("{e:?}"))?,
        minor_version: 512,
        compatible_brands: vec![
            str::parse("isom").map_err(|e| format!("{e:?}"))?,
            str::parse("iso2").map_err(|e| format!("{e:?}"))?,
        ],
        timescale: rendered.sample_rate,
    };
    let mut writer = Mp4Writer::write_start(std::io::BufWriter::new(file), &config)
        .map_err(|e| format!("mp4 start: {e}"))?;
    let freq_index = match rendered.sample_rate {
        44_100 => mp4::SampleFreqIndex::Freq44100,
        48_000 => mp4::SampleFreqIndex::Freq48000,
        other => return Err(format!("AAC export needs 44.1 or 48 kHz, not {other}")),
    };
    writer
        .add_track(&TrackConfig {
            track_type: TrackType::Audio,
            timescale: rendered.sample_rate,
            language: String::from("und"),
            media_conf: MediaConfig::AacConfig(AacConfig {
                bitrate: bit_rate,
                profile: mp4::AudioObjectType::AacLowComplexity,
                freq_index,
                chan_conf: mp4::ChannelConfig::Stereo,
            }),
        })
        .map_err(|e| format!("mp4 track: {e}"))?;
    let mut start = 0u64;
    for frame in &frames {
        writer
            .write_sample(
                1,
                &Mp4Sample {
                    start_time: start,
                    duration: 1024,
                    rendering_offset: 0,
                    is_sync: true,
                    bytes: bytes::Bytes::copy_from_slice(frame),
                },
            )
            .map_err(|e| format!("mp4 sample: {e}"))?;
        start += 1024;
    }
    writer.write_end().map_err(|e| format!("mp4 end: {e}"))?;
    Ok(())
}

/// Ogg Vorbis through `vorbis_rs`; `bitrate_kbps` maps to a quality setting.
fn write_ogg(rendered: &Rendered, path: &Path, bitrate_kbps: u32) -> Result<(), String> {
    use std::num::{NonZeroU8, NonZeroU32};
    use vorbis_rs::{VorbisBitrateManagementStrategy, VorbisEncoderBuilder};
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)
            .map_err(|e| format!("cannot create {}: {e}", parent.display()))?;
    }
    let quality = match bitrate_kbps {
        0..=96 => 0.2,
        97..=128 => 0.35,
        129..=160 => 0.5,
        161..=192 => 0.65,
        193..=256 => 0.8,
        _ => 0.95,
    };
    let file = std::fs::File::create(path)
        .map_err(|e| format!("cannot write {}: {e}", path.display()))?;
    let rate = NonZeroU32::new(rendered.sample_rate).ok_or("bad sample rate")?;
    let channels = NonZeroU8::new(2).ok_or("bad channel count")?;
    let mut builder = VorbisEncoderBuilder::new(rate, channels, std::io::BufWriter::new(file))
        .map_err(|e| format!("vorbis encoder: {e}"))?;
    builder.bitrate_management_strategy(VorbisBitrateManagementStrategy::QualityVbr {
        target_quality: quality,
    });
    let mut encoder = builder.build().map_err(|e| format!("vorbis build: {e}"))?;
    let frames = rendered.samples.len() / 2;
    let mut left = Vec::with_capacity(frames);
    let mut right = Vec::with_capacity(frames);
    for frame in 0..frames {
        left.push(rendered.samples[frame * 2].clamp(-1.0, 1.0));
        right.push(rendered.samples[frame * 2 + 1].clamp(-1.0, 1.0));
    }
    for chunk in 0..frames.div_ceil(4096) {
        let start = chunk * 4096;
        let end = ((chunk + 1) * 4096).min(frames);
        encoder
            .encode_audio_block(&[&left[start..end], &right[start..end]])
            .map_err(|e| format!("vorbis encode: {e}"))?;
    }
    encoder.finish().map_err(|e| format!("vorbis finish: {e}"))?;
    Ok(())
}
