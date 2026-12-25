//! Wraps FDK's raw AAC frames in an MP4 container and reads the file back, so
//! the M4A path is proven rather than assumed. Dev tool, not shipped.
//!
//!   cargo run --release -p spicylab-engine --example m4a_check

use fdk_aac::enc::{AudioObjectType, BitRate, ChannelMode, Encoder, EncoderParams, Transport};
use mp4::{AacConfig, MediaConfig, Mp4Config, Mp4Sample, Mp4Writer, TrackConfig, TrackType};
use std::f32::consts::TAU;

fn main() {
    let rate = 44_100u32;
    let seconds = 1.0f64;
    let n = (seconds * rate as f64) as usize;
    let mut pcm: Vec<i16> = Vec::with_capacity(n * 2);
    for i in 0..n {
        let v = 0.3 * (TAU * 440.0 * i as f32 / rate as f32).sin();
        let s = (v.clamp(-1.0, 1.0) * 32767.0) as i16;
        pcm.push(s);
        pcm.push(s);
    }

    let params = EncoderParams {
        bit_rate: BitRate::Cbr(192_000),
        sample_rate: rate,
        transport: Transport::Raw,
        channels: ChannelMode::Stereo,
        audio_object_type: AudioObjectType::Mpeg4LowComplexity,
    };
    let encoder = Encoder::new(params).expect("aac encoder");
    let mut out = vec![0u8; 32768];
    let mut frames: Vec<Vec<u8>> = Vec::new();
    for chunk in pcm.chunks(2048) {
        match encoder.encode(chunk, &mut out) {
            Ok(info) if info.output_size > 0 => frames.push(out[..info.output_size].to_vec()),
            Ok(_) => {}
            Err(e) => {
                println!("aac: encode error: {e:?}");
                return;
            }
        }
    }

    let path = std::env::temp_dir().join("spicylab-check.m4a");
    let file = std::fs::File::create(&path).expect("create m4a");
    let config = Mp4Config {
        major_brand: str::parse("isom").unwrap(),
        minor_version: 512,
        compatible_brands: vec![str::parse("isom").unwrap(), str::parse("iso2").unwrap()],
        timescale: rate,
    };
    let mut writer =
        Mp4Writer::write_start(std::io::BufWriter::new(file), &config).expect("mp4 start");
    let track = TrackConfig {
        track_type: TrackType::Audio,
        timescale: rate,
        language: String::from("und"),
        media_conf: MediaConfig::AacConfig(AacConfig {
            bitrate: 192_000,
            profile: mp4::AudioObjectType::AacLowComplexity,
            freq_index: mp4::SampleFreqIndex::Freq44100,
            chan_conf: mp4::ChannelConfig::Stereo,
        }),
    };
    writer.add_track(&track).expect("add track");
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
            .expect("write sample");
        start += 1024;
    }
    writer.write_end().expect("mp4 end");
    drop(writer);

    let size = std::fs::metadata(&path).map(|m| m.len()).unwrap_or(0);
    match decode(&path) {
        Ok((decoded, peak, decoded_rate)) => println!(
            "m4a: {} frames · {size} bytes · decoded {decoded} frames at {decoded_rate} Hz · peak {peak:.3} · {}",
            frames.len(),
            path.display()
        ),
        Err(e) => println!("m4a: wrote {size} bytes but decode failed: {e}"),
    }
}

fn decode(path: &std::path::Path) -> Result<(usize, f32, u32), String> {
    use symphonia::core::codecs::DecoderOptions;
    use symphonia::core::formats::FormatOptions;
    use symphonia::core::io::MediaSourceStream;
    use symphonia::core::meta::MetadataOptions;
    use symphonia::core::probe::Hint;

    let file = std::fs::File::open(path).map_err(|e| e.to_string())?;
    let mss = MediaSourceStream::new(Box::new(file), Default::default());
    let mut hint = Hint::new();
    hint.with_extension("m4a");
    let probed = symphonia::default::get_probe()
        .format(&hint, mss, &FormatOptions::default(), &MetadataOptions::default())
        .map_err(|e| e.to_string())?;
    let mut format = probed.format;
    let track = format.default_track().ok_or("no track")?.clone();
    let rate = track.codec_params.sample_rate.unwrap_or(0);
    let mut decoder = symphonia::default::get_codecs()
        .make(&track.codec_params, &DecoderOptions::default())
        .map_err(|e| e.to_string())?;
    let mut frames = 0usize;
    let mut peak = 0.0f32;
    while let Ok(packet) = format.next_packet() {
        if packet.track_id() != track.id {
            continue;
        }
        if let Ok(decoded) = decoder.decode(&packet) {
            let spec = *decoded.spec();
            let mut buf =
                symphonia::core::audio::SampleBuffer::<f32>::new(decoded.capacity() as u64, spec);
            buf.copy_interleaved_ref(decoded);
            for s in buf.samples() {
                if s.abs() > peak {
                    peak = s.abs();
                }
            }
            frames += buf.samples().len() / spec.channels.count();
        }
    }
    Ok((frames, peak, rate))
}
