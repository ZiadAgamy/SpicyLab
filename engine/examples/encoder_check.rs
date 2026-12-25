//! Proves the MP3 and AAC encoders really encode: render a second of tone,
//! encode it, then decode the result back with Symphonia and report what came
//! out. Dev tool, not shipped.
//!
//!   cargo run --release -p spicylab-engine --example encoder_check

use std::f32::consts::TAU;

fn tone(seconds: f64, rate: u32) -> Vec<f32> {
    let n = (seconds * rate as f64) as usize;
    (0..n)
        .map(|i| 0.3 * (TAU * 440.0 * i as f32 / rate as f32).sin())
        .collect()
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
    if let Some(ext) = path.extension().and_then(|e| e.to_str()) {
        hint.with_extension(ext);
    }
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

fn main() {
    let rate = 44_100u32;
    let samples = tone(1.0, rate);

    {
        use mp3lame_encoder::{Bitrate, Builder, FlushNoGap, InterleavedPcm, Mode, Quality};
        let mut builder = Builder::new().expect("lame builder");
        builder.set_num_channels(2).unwrap();
        builder.set_sample_rate(rate).unwrap();
        builder.set_brate(Bitrate::Kbps192).unwrap();
        builder.set_mode(Mode::JointStereo).unwrap();
        builder.set_quality(Quality::Best).unwrap();
        let mut encoder = builder.build().expect("lame encoder");
        let mut pcm = Vec::with_capacity(samples.len() * 2);
        for s in &samples {
            let v = (s.clamp(-1.0, 1.0) * 32767.0) as i16;
            pcm.push(v);
            pcm.push(v);
        }
        let mut out = vec![
            std::mem::MaybeUninit::<u8>::uninit();
            mp3lame_encoder::max_required_buffer_size(samples.len())
        ];
        let produced = encoder
            .encode(InterleavedPcm(&pcm), &mut out)
            .expect("mp3 encode");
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
        let out = bytes;
        let path = std::env::temp_dir().join("spicylab-check.mp3");
        std::fs::write(&path, &out).expect("write mp3");
        match decode(&path) {
            Ok((frames, peak, decoded_rate)) => println!(
                "mp3: {} bytes · decoded {frames} frames at {decoded_rate} Hz · peak {peak:.3} · {}",
                out.len(),
                path.display()
            ),
            Err(e) => println!("mp3: wrote {} bytes but decode failed: {e}", out.len()),
        }
    }

    {
        use fdk_aac::enc::{AudioObjectType, BitRate, ChannelMode, Encoder, EncoderParams, Transport};
        let params = EncoderParams {
            bit_rate: BitRate::Cbr(192_000),
            sample_rate: rate,
            transport: Transport::Adts,
            channels: ChannelMode::Stereo,
            audio_object_type: AudioObjectType::Mpeg4LowComplexity,
        };
        let encoder = Encoder::new(params).expect("aac encoder");
        let mut pcm = Vec::with_capacity(samples.len() * 2);
        for s in &samples {
            let v = (s.clamp(-1.0, 1.0) * 32767.0) as i16;
            pcm.push(v);
            pcm.push(v);
        }
        let mut out = vec![0u8; 32768];
        let mut file: Vec<u8> = Vec::new();
        let mut frames_in = 0usize;
        for chunk in pcm.chunks(2048) {
            match encoder.encode(chunk, &mut out) {
                Ok(info) => {
                    file.extend_from_slice(&out[..info.output_size]);
                    frames_in += 1;
                }
                Err(e) => {
                    println!("aac: encode error after {frames_in} chunks: {e:?}");
                    break;
                }
            }
        }
        let path = std::env::temp_dir().join("spicylab-check.aac");
        std::fs::write(&path, &file).expect("write aac");
        let written = file.len();
        match decode(&path) {
            Ok((frames, peak, decoded_rate)) => println!(
                "aac: {written} bytes encoded · decoded {frames} frames at {decoded_rate} Hz · peak {peak:.3} · {}",
                path.display()
            ),
            Err(e) => println!("aac: wrote {written} bytes but decode failed: {e}"),
        }
    }
}
