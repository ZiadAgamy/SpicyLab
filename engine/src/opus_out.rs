//! Ogg Opus export, encoded through the vendored libopus.
//!
//! The engine renders at whatever rate the device runs at, and Opus only takes
//! 8/12/16/24/48 kHz, so anything else is resampled to 48 kHz first with a
//! windowed-sinc kernel. The Ogg container is written by hand: an OpusHead
//! page, an OpusTags page, then audio pages of at most one second, each
//! carrying the granule position players use to find the length.

use crate::Rendered;
use std::io::Write;
use std::path::Path;

#[repr(C)]
struct OpusEncoder {
    _private: [u8; 0],
}

const OPUS_APPLICATION_AUDIO: i32 = 2049;
const OPUS_SET_BITRATE_REQUEST: i32 = 4002;
const OPUS_SET_VBR_REQUEST: i32 = 4006;
const OPUS_GET_LOOKAHEAD_REQUEST: i32 = 4027;

extern "C" {
    fn opus_encoder_create(
        fs: i32,
        channels: i32,
        application: i32,
        error: *mut i32,
    ) -> *mut OpusEncoder;
    fn opus_encoder_destroy(st: *mut OpusEncoder);
    fn opus_encode_float(
        st: *mut OpusEncoder,
        pcm: *const f32,
        frame_size: i32,
        data: *mut u8,
        max_data_bytes: i32,
    ) -> i32;
    fn opus_encoder_ctl(st: *mut OpusEncoder, request: i32, ...) -> i32;
}

/// Windowed-sinc resampling, one channel at a time. Sixteen taps either side is
/// plenty for a one-off export and costs nothing next to encoding.
fn resample_channel(input: &[f32], from: u32, to: u32) -> Vec<f32> {
    if from == to || input.is_empty() {
        return input.to_vec();
    }
    let ratio = to as f64 / from as f64;
    let out_len = ((input.len() as f64) * ratio).ceil() as usize;
    let half = 16.0f64;
    let cutoff = if to > from { 0.5 } else { 0.5 * ratio };
    let mut out = Vec::with_capacity(out_len);
    for n in 0..out_len {
        let t = n as f64 * from as f64 / to as f64;
        let first = (t - half).floor() as i64;
        let last = (t + half).ceil() as i64;
        let mut sum = 0.0f64;
        let mut weight = 0.0f64;
        for i in first..=last {
            let d = t - i as f64;
            if d.abs() >= half {
                continue;
            }
            let x = std::f64::consts::PI * d * 2.0 * cutoff;
            let sinc = if x.abs() < 1e-9 { 1.0 } else { x.sin() / x };
            let w = 0.42
                + 0.5 * (std::f64::consts::PI * d / half).cos()
                + 0.08 * (2.0 * std::f64::consts::PI * d / half).cos();
            let h = sinc * w;
            if i >= 0 && (i as usize) < input.len() {
                sum += input[i as usize] as f64 * h;
            }
            weight += h;
        }
        out.push(if weight.abs() > 1e-9 {
            (sum / weight) as f32
        } else {
            0.0
        });
    }
    out
}

fn resample(interleaved: &[f32], channels: usize, from: u32, to: u32) -> Vec<f32> {
    if from == to {
        return interleaved.to_vec();
    }
    let frames = interleaved.len() / channels;
    let mut lanes: Vec<Vec<f32>> = (0..channels)
        .map(|c| (0..frames).map(|f| interleaved[f * channels + c]).collect())
        .collect();
    for lane in lanes.iter_mut() {
        *lane = resample_channel(lane, from, to);
    }
    let out_frames = lanes[0].len();
    let mut out = Vec::with_capacity(out_frames * channels);
    for f in 0..out_frames {
        for lane in lanes.iter() {
            out.push(lane[f]);
        }
    }
    out
}

/// Ogg CRC-32: polynomial 0x04c11db7, no reflection, no final xor.
fn crc32(data: &[u8]) -> u32 {
    static TABLE: std::sync::OnceLock<[u32; 256]> = std::sync::OnceLock::new();
    let table = TABLE.get_or_init(|| {
        let mut table = [0u32; 256];
        for (i, slot) in table.iter_mut().enumerate() {
            let mut r = (i as u32) << 24;
            for _ in 0..8 {
                r = if r & 0x8000_0000 != 0 {
                    (r << 1) ^ 0x04c1_1db7
                } else {
                    r << 1
                };
            }
            *slot = r;
        }
        table
    });
    let mut crc = 0u32;
    for byte in data {
        crc = (crc << 8) ^ table[(((crc >> 24) as u8) ^ byte) as usize];
    }
    crc
}

struct OggWriter<W: Write> {
    out: W,
    serial: u32,
    sequence: u32,
}

impl<W: Write> OggWriter<W> {
    fn new(out: W, serial: u32) -> Self {
        Self {
            out,
            serial,
            sequence: 0,
        }
    }

    fn page(&mut self, header_type: u8, granule: u64, packets: &[&[u8]]) -> Result<(), String> {
        let mut segments: Vec<u8> = Vec::new();
        let mut body: Vec<u8> = Vec::new();
        for packet in packets {
            let mut left = packet.len();
            while left >= 255 {
                segments.push(255);
                left -= 255;
            }
            segments.push(left as u8);
            body.extend_from_slice(packet);
        }
        if segments.len() > 255 {
            return Err("ogg page has too many segments".to_string());
        }
        let mut page = Vec::with_capacity(27 + segments.len() + body.len());
        page.extend_from_slice(b"OggS");
        page.push(0);
        page.push(header_type);
        page.extend_from_slice(&(granule as i64).to_le_bytes());
        page.extend_from_slice(&self.serial.to_le_bytes());
        page.extend_from_slice(&self.sequence.to_le_bytes());
        page.extend_from_slice(&0u32.to_le_bytes());
        page.push(segments.len() as u8);
        page.extend_from_slice(&segments);
        page.extend_from_slice(&body);
        let crc = crc32(&page);
        page[22..26].copy_from_slice(&crc.to_le_bytes());
        self.out
            .write_all(&page)
            .map_err(|e| format!("cannot write ogg page: {e}"))?;
        self.sequence += 1;
        Ok(())
    }

    fn finish(mut self) -> Result<(), String> {
        self.out
            .flush()
            .map_err(|e| format!("cannot flush ogg stream: {e}"))
    }
}

/// Stereo Ogg Opus at 48 kHz, `bitrate_kbps` per second across both channels.
/// Write an Opus file with the project's details in its tags packet.
pub fn write_opus_tagged(
    rendered: &Rendered,
    path: &Path,
    bitrate_kbps: u32,
    comments: &[(String, String)],
) -> Result<(), String> {
    write_opus_with(rendered, path, bitrate_kbps, comments)
}

pub fn write_opus(rendered: &Rendered, path: &Path, bitrate_kbps: u32) -> Result<(), String> {
    write_opus_with(rendered, path, bitrate_kbps, &[])
}

fn write_opus_with(
    rendered: &Rendered,
    path: &Path,
    bitrate_kbps: u32,
    comments: &[(String, String)],
) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)
            .map_err(|e| format!("cannot create {}: {e}", parent.display()))?;
    }
    let channels: usize = 2;
    let rate: u32 = 48_000;
    let samples = if rendered.sample_rate == rate {
        rendered.samples.clone()
    } else {
        resample(&rendered.samples, channels, rendered.sample_rate, rate)
    };
    let frames = samples.len() / channels;

    let mut error = 0i32;
    let encoder = unsafe {
        opus_encoder_create(rate as i32, channels as i32, OPUS_APPLICATION_AUDIO, &mut error)
    };
    if encoder.is_null() || error != 0 {
        return Err(format!("opus encoder could not start (error {error})"));
    }

    let mut lookahead = 0i32;
    unsafe {
        let _ = opus_encoder_ctl(
            encoder,
            OPUS_SET_BITRATE_REQUEST,
            (bitrate_kbps * 1000) as i32,
        );
        let _ = opus_encoder_ctl(encoder, OPUS_SET_VBR_REQUEST, 1i32);
        let _ = opus_encoder_ctl(
            encoder,
            OPUS_GET_LOOKAHEAD_REQUEST,
            &mut lookahead as *mut i32,
        );
    }
    let pre_skip = lookahead.max(0) as u16;

    let mut head = Vec::with_capacity(19);
    head.extend_from_slice(b"OpusHead");
    head.push(1);
    head.push(channels as u8);
    head.extend_from_slice(&pre_skip.to_le_bytes());
    head.extend_from_slice(&rate.to_le_bytes());
    head.extend_from_slice(&0i16.to_le_bytes());
    head.push(0);

    let vendor = b"SpicyLab";
    let mut tags = Vec::new();
    tags.extend_from_slice(b"OpusTags");
    tags.extend_from_slice(&(vendor.len() as u32).to_le_bytes());
    tags.extend_from_slice(vendor);
    tags.extend_from_slice(&(comments.len() as u32).to_le_bytes());
    for (key, value) in comments {
        let entry = format!("{key}={value}");
        tags.extend_from_slice(&(entry.len() as u32).to_le_bytes());
        tags.extend_from_slice(entry.as_bytes());
    }

    let file =
        std::fs::File::create(path).map_err(|e| format!("cannot write {}: {e}", path.display()))?;
    let mut writer = OggWriter::new(std::io::BufWriter::new(file), 0x5350_594c);
    writer.page(0x02, 0, &[&head])?;
    writer.page(0x00, 0, &[&tags])?;

    let frame_size: usize = 960; // 20 ms at 48 kHz
    let mut encoded: Vec<u8> = vec![0u8; 4000];
    let mut page_packets: Vec<Vec<u8>> = Vec::new();
    let mut page_samples: u64 = 0;
    let mut total_samples: u64 = 0;
    let mut offset = 0usize;
    let mut block: Vec<f32> = vec![0.0; frame_size * channels];

    loop {
        let left = frames.saturating_sub(offset);
        let take = left.min(frame_size);
        for index in 0..frame_size * channels {
            block[index] = if index < take * channels {
                samples[offset * channels + index]
            } else {
                0.0
            };
        }
        let written = unsafe {
            opus_encode_float(
                encoder,
                block.as_ptr(),
                frame_size as i32,
                encoded.as_mut_ptr(),
                encoded.len() as i32,
            )
        };
        if written < 0 {
            unsafe { opus_encoder_destroy(encoder) };
            return Err(format!("opus encode failed ({written})"));
        }
        page_packets.push(encoded[..written as usize].to_vec());
        page_samples += frame_size as u64;
        total_samples += take as u64;
        offset += take;
        // One page a second, which every player handles.
        if page_samples >= rate as u64 || offset >= frames {
            let refs: Vec<&[u8]> = page_packets.iter().map(|packet| packet.as_slice()).collect();
            let granule = pre_skip as u64 + total_samples;
            let last = offset >= frames;
            writer.page(if last { 0x04 } else { 0x00 }, granule, &refs)?;
            page_packets.clear();
            page_samples = 0;
        }
        if offset >= frames {
            break;
        }
    }
    unsafe { opus_encoder_destroy(encoder) };
    writer.finish()
}
