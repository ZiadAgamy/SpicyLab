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

/// Encode a render and carry the project's details into the file where the
/// format can hold them: a WAV gets a RIFF LIST/INFO chunk, an MP3 gets an
/// ID3v2.3 tag with the cover as the front picture.
pub fn encode_with_meta(
    rendered: &Rendered,
    path: &Path,
    format: &str,
    bit_depth: u32,
    bitrate_kbps: u32,
    meta: Option<&crate::project::ProjectMeta>,
) -> Result<ExportReport, String> {
    if format == "opus" || format == "ogg" {
        // The tags live inside the ogg pages, so they are written with the
        // audio rather than patched in afterwards.
        let comments = meta.map(vorbis_comments).unwrap_or_default();
        if format == "opus" {
            crate::opus_out::write_opus_tagged(rendered, path, bitrate_kbps, &comments)?;
        } else {
            write_ogg_with(rendered, path, bitrate_kbps, &comments)?;
        }
        let bytes = std::fs::metadata(path).map(|m| m.len()).unwrap_or(0);
        return Ok(ExportReport {
            path: path.display().to_string(),
            bytes,
            seconds: rendered.seconds,
            sample_rate: rendered.sample_rate,
        });
    }
    let report = encode(rendered, path, format, bit_depth, bitrate_kbps)?;
    if let Some(meta) = meta {
        match format {
            "wav" => tag_wav(path, meta)?,
            "mp3" => tag_mp3(path, meta)?,
            "flac" => tag_flac(path, meta)?,
            "m4a" => tag_m4a(path, meta)?,
            _ => {}
        }
    }
    Ok(report)
}

/// The details worth writing, as (four-letter id, text).
fn info_fields(meta: &crate::project::ProjectMeta) -> Vec<(&'static str, String)> {
    let mut out = Vec::new();
    let mut push = |id: &'static str, value: &str| {
        let text = value.trim();
        if !text.is_empty() {
            out.push((id, text.to_string()));
        }
    };
    push("INAM", &meta.title);
    push("IART", &meta.artist);
    push("IPRD", &meta.album);
    push("IGNR", &meta.genre);
    out
}

fn even(mut bytes: Vec<u8>) -> Vec<u8> {
    if bytes.len() % 2 == 1 {
        bytes.push(0);
    }
    bytes
}

/// Put the details in a WAV as a LIST/INFO chunk, which players read as the
/// track's title, artist, album and genre.
fn tag_wav(path: &Path, meta: &crate::project::ProjectMeta) -> Result<(), String> {
    let fields = info_fields(meta);
    if fields.is_empty() {
        return Ok(());
    }
    let mut body = Vec::new();
    body.extend_from_slice(b"INFO");
    for (id, value) in fields {
        let mut text = value.into_bytes();
        text.push(0);
        body.extend_from_slice(id.as_bytes());
        body.extend_from_slice(&(text.len() as u32).to_le_bytes());
        body.extend_from_slice(&even(text));
    }
    let mut chunk = Vec::new();
    chunk.extend_from_slice(b"LIST");
    chunk.extend_from_slice(&(body.len() as u32).to_le_bytes());
    chunk.extend_from_slice(&body);
    let chunk = even(chunk);

    let mut bytes = std::fs::read(path).map_err(|e| format!("cannot read {}: {e}", path.display()))?;
    if bytes.len() < 44 || &bytes[0..4] != b"RIFF" {
        return Err(format!("{} is not a wav", path.display()));
    }
    // The header is fixed: fmt follows RIFF, and data comes after it. Look for
    // the data chunk inside the header only, never in the audio that follows.
    let header_end = bytes.len().min(256);
    let data_at = bytes[12..header_end]
        .windows(4)
        .position(|w| w == b"data")
        .map(|at| at + 12)
        .ok_or_else(|| format!("{} has no data chunk", path.display()))?;
    bytes.splice(data_at..data_at, chunk.iter().copied());
    let riff_len = (bytes.len() - 8) as u32;
    bytes[4..8].copy_from_slice(&riff_len.to_le_bytes());
    std::fs::write(path, &bytes).map_err(|e| format!("cannot write {}: {e}", path.display()))
}

/// Plain base64, for the picture entry in a Vorbis comment.
fn base64(bytes: &[u8]) -> String {
    const ALPHABET: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = *chunk.get(1).unwrap_or(&0) as u32;
        let b2 = *chunk.get(2).unwrap_or(&0) as u32;
        let triple = (b0 << 16) | (b1 << 8) | b2;
        out.push(ALPHABET[(triple >> 18) as usize & 0x3F] as char);
        out.push(ALPHABET[(triple >> 12) as usize & 0x3F] as char);
        out.push(if chunk.len() > 1 {
            ALPHABET[(triple >> 6) as usize & 0x3F] as char
        } else {
            '='
        });
        out.push(if chunk.len() > 2 {
            ALPHABET[triple as usize & 0x3F] as char
        } else {
            '='
        });
    }
    out
}

/// The details as Vorbis comment pairs, with the cover as the standard
/// METADATA_BLOCK_PICTURE entry so flac, ogg and opus players all show it.
fn vorbis_comments(meta: &crate::project::ProjectMeta) -> Vec<(String, String)> {
    let mut out: Vec<(String, String)> = vorbis_fields(meta)
        .into_iter()
        .map(|(key, value)| (key.to_string(), value))
        .collect();
    if let Some(picture) = flac_picture(&meta.cover) {
        out.push(("METADATA_BLOCK_PICTURE".to_string(), base64(&picture)));
    }
    out
}

/// The details as Vorbis comment entries, which is what flac, ogg and opus
/// all read.
fn vorbis_fields(meta: &crate::project::ProjectMeta) -> Vec<(&'static str, String)> {
    let mut out = Vec::new();
    let mut push = |key: &'static str, value: &str| {
        let text = value.trim();
        if !text.is_empty() {
            out.push((key, text.to_string()));
        }
    };
    push("TITLE", &meta.title);
    push("ARTIST", &meta.artist);
    push("ALBUM", &meta.album);
    push("GENRE", &meta.genre);
    out
}

/// A Vorbis comment body: vendor, then one KEY=value per entry.
fn vorbis_comment(fields: &[(&'static str, String)]) -> Vec<u8> {
    let vendor = b"SpicyLab";
    let mut body = Vec::new();
    body.extend_from_slice(&(vendor.len() as u32).to_le_bytes());
    body.extend_from_slice(vendor);
    body.extend_from_slice(&(fields.len() as u32).to_le_bytes());
    for (key, value) in fields {
        let entry = format!("{key}={value}");
        body.extend_from_slice(&(entry.len() as u32).to_le_bytes());
        body.extend_from_slice(entry.as_bytes());
    }
    body
}

/// The picture's width and height, read from a PNG header when there is one.
fn image_size(bytes: &[u8]) -> (u32, u32) {
    if bytes.len() > 24 && &bytes[0..8] == b"\x89PNG\r\n\x1a\n" {
        let width = u32::from_be_bytes([bytes[16], bytes[17], bytes[18], bytes[19]]);
        let height = u32::from_be_bytes([bytes[20], bytes[21], bytes[22], bytes[23]]);
        (width, height)
    } else {
        (0, 0)
    }
}

/// A FLAC PICTURE block body, with the cover as the front picture.
fn flac_picture(cover: &str) -> Option<Vec<u8>> {
    let bytes = std::fs::read(cover).ok()?;
    if bytes.is_empty() {
        return None;
    }
    let lower = cover.to_ascii_lowercase();
    let mime = if lower.ends_with(".png") {
        "image/png"
    } else if lower.ends_with(".gif") {
        "image/gif"
    } else {
        "image/jpeg"
    };
    let (width, height) = image_size(&bytes);
    let mut body = Vec::new();
    body.extend_from_slice(&3u32.to_be_bytes()); // front cover
    body.extend_from_slice(&(mime.len() as u32).to_be_bytes());
    body.extend_from_slice(mime.as_bytes());
    body.extend_from_slice(&0u32.to_be_bytes()); // empty description
    body.extend_from_slice(&width.to_be_bytes());
    body.extend_from_slice(&height.to_be_bytes());
    body.extend_from_slice(&24u32.to_be_bytes()); // colour depth
    body.extend_from_slice(&0u32.to_be_bytes()); // not indexed
    body.extend_from_slice(&(bytes.len() as u32).to_be_bytes());
    body.extend_from_slice(&bytes);
    Some(body)
}

/// Put the details in a FLAC as its Vorbis comment block, and the cover as a
/// picture block. The audio frames are copied across untouched.
fn tag_flac(path: &Path, meta: &crate::project::ProjectMeta) -> Result<(), String> {
    let bytes = std::fs::read(path).map_err(|e| format!("cannot read {}: {e}", path.display()))?;
    if bytes.len() < 8 || &bytes[0..4] != b"fLaC" {
        return Err(format!("{} is not a flac", path.display()));
    }
    let mut pos = 4;
    let mut blocks: Vec<(u8, Vec<u8>)> = Vec::new();
    while pos + 4 <= bytes.len() {
        let header = bytes[pos];
        let last = header & 0x80 != 0;
        let kind = header & 0x7F;
        let len = ((bytes[pos + 1] as usize) << 16)
            | ((bytes[pos + 2] as usize) << 8)
            | bytes[pos + 3] as usize;
        if pos + 4 + len > bytes.len() {
            return Err(format!("{} has a truncated metadata block", path.display()));
        }
        blocks.push((kind, bytes[pos + 4..pos + 4 + len].to_vec()));
        pos += 4 + len;
        if last {
            break;
        }
    }
    let audio = &bytes[pos..];
    // Replace anything we wrote before, and leave the encoder's own blocks alone.
    blocks.retain(|(kind, _)| *kind != 4 && *kind != 6);
    let fields = vorbis_fields(meta);
    if !fields.is_empty() {
        blocks.push((4, vorbis_comment(&fields)));
    }
    if let Some(picture) = flac_picture(&meta.cover) {
        blocks.push((6, picture));
    }
    let mut out = Vec::with_capacity(bytes.len() + 1024);
    out.extend_from_slice(b"fLaC");
    for (index, (kind, body)) in blocks.iter().enumerate() {
        let last = index + 1 == blocks.len();
        out.push(if last { 0x80 | kind } else { *kind });
        out.push(((body.len() >> 16) & 0xFF) as u8);
        out.push(((body.len() >> 8) & 0xFF) as u8);
        out.push((body.len() & 0xFF) as u8);
        out.extend_from_slice(body);
    }
    out.extend_from_slice(audio);
    std::fs::write(path, &out).map_err(|e| format!("cannot write {}: {e}", path.display()))
}

/// One mp4 atom: a size, a four-letter name, and the body.
fn atom(kind: &[u8; 4], body: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(body.len() + 8);
    out.extend_from_slice(&((body.len() + 8) as u32).to_be_bytes());
    out.extend_from_slice(kind);
    out.extend_from_slice(body);
    out
}

/// A metadata value: the type is in the flags word (1 = text, 13 = jpeg,
/// 14 = png), then a zero locale, then the value itself.
fn data_atom(kind_flags: u32, payload: &[u8]) -> Vec<u8> {
    let mut body = Vec::with_capacity(payload.len() + 8);
    body.extend_from_slice(&kind_flags.to_be_bytes());
    body.extend_from_slice(&0u32.to_be_bytes());
    body.extend_from_slice(payload);
    atom(b"data", &body)
}

fn text_item(kind: &[u8; 4], text: &str) -> Vec<u8> {
    atom(kind, &data_atom(1, text.as_bytes()))
}

fn cover_item(cover: &str) -> Option<Vec<u8>> {
    let bytes = std::fs::read(cover).ok()?;
    if bytes.is_empty() {
        return None;
    }
    let lower = cover.to_ascii_lowercase();
    let kind_flags = if lower.ends_with(".png") { 14 } else { 13 };
    Some(atom(b"covr", &data_atom(kind_flags, &bytes)))
}

/// Put the details in an m4a as the iTunes-style atoms players read: a udta
/// box holding meta/ilst with the name, artist, album, genre and cover. The
/// moov box is rebuilt with the new size; the audio in mdat does not move, so
/// the chunk offsets stay right.
fn tag_m4a(path: &Path, meta: &crate::project::ProjectMeta) -> Result<(), String> {
    let bytes = std::fs::read(path).map_err(|e| format!("cannot read {}: {e}", path.display()))?;
    let mut pos = 0usize;
    let mut moov: Option<(usize, usize)> = None;
    let mut mdat_end = 0usize;
    while pos + 8 <= bytes.len() {
        let size = u32::from_be_bytes([bytes[pos], bytes[pos + 1], bytes[pos + 2], bytes[pos + 3]])
            as usize;
        let kind = &bytes[pos + 4..pos + 8];
        if size < 8 || pos + size > bytes.len() {
            break;
        }
        if kind == b"moov" {
            moov = Some((pos, size));
        }
        if kind == b"mdat" {
            mdat_end = pos + size;
        }
        pos += size;
    }
    let (start, size) = moov.ok_or_else(|| format!("{} has no moov box", path.display()))?;
    let body = &bytes[start + 8..start + size];
    if body.windows(4).any(|w| w == b"udta") {
        return Ok(()); // already carries a user data box
    }
    if start < mdat_end {
        return Err(format!(
            "{} keeps its moov before the audio, which would need the chunk offsets moved",
            path.display()
        ));
    }

    let mut items = Vec::new();
    let mut push = |kind: &[u8; 4], value: &str| {
        let text = value.trim();
        if !text.is_empty() {
            items.extend_from_slice(&text_item(kind, text));
        }
    };
    push(b"\xa9nam", &meta.title);
    push(b"\xa9ART", &meta.artist);
    push(b"\xa9alb", &meta.album);
    push(b"\xa9gen", &meta.genre);
    if let Some(cover) = cover_item(&meta.cover) {
        items.extend_from_slice(&cover);
    }
    if items.is_empty() {
        return Ok(());
    }

    let ilst = atom(b"ilst", &items);
    let mut handler = Vec::new();
    handler.extend_from_slice(&[0, 0, 0, 0]); // version and flags
    handler.extend_from_slice(&0u32.to_be_bytes()); // predefined
    handler.extend_from_slice(b"mdir"); // this is metadata
    handler.extend_from_slice(b"appl"); // written by an application
    handler.extend_from_slice(&[0u8; 12]); // reserved
    handler.push(0); // empty name
    let mut meta_body = vec![0, 0, 0, 0]; // version and flags
    meta_body.extend_from_slice(&atom(b"hdlr", &handler));
    meta_body.extend_from_slice(&ilst);
    let udta = atom(b"udta", &atom(b"meta", &meta_body));

    let mut out = Vec::with_capacity(bytes.len() + udta.len());
    // Everything before the moov box is copied as it is, then the moov with its
    // new size and the user data box at the end of it.
    out.extend_from_slice(&bytes[..start]);
    out.extend_from_slice(&((size + udta.len()) as u32).to_be_bytes());
    out.extend_from_slice(b"moov");
    out.extend_from_slice(body);
    out.extend_from_slice(&udta);
    out.extend_from_slice(&bytes[start + size..]);
    std::fs::write(path, &out).map_err(|e| format!("cannot write {}: {e}", path.display()))
}

/// One ID3v2.3 text frame, UTF-16 so any name survives.
fn id3_text(id: &[u8; 4], text: &str) -> Vec<u8> {
    let mut payload = vec![1u8]; // encoding: UTF-16 with byte order mark
    payload.extend_from_slice(&[0xFF, 0xFE]);
    for unit in text.encode_utf16() {
        payload.extend_from_slice(&unit.to_le_bytes());
    }
    let mut frame = Vec::new();
    frame.extend_from_slice(id);
    frame.extend_from_slice(&(payload.len() as u32).to_be_bytes());
    frame.extend_from_slice(&[0, 0]);
    frame.extend_from_slice(&payload);
    frame
}

/// The front cover as an APIC frame, when there is a picture to read.
fn id3_cover(path: &str) -> Option<Vec<u8>> {
    let bytes = std::fs::read(path).ok()?;
    if bytes.is_empty() {
        return None;
    }
    let lower = path.to_ascii_lowercase();
    let mime = if lower.ends_with(".png") {
        "image/png"
    } else if lower.ends_with(".gif") {
        "image/gif"
    } else {
        "image/jpeg"
    };
    let mut payload = vec![0u8]; // encoding: latin1 for the two strings
    payload.extend_from_slice(mime.as_bytes());
    payload.push(0);
    payload.push(3); // picture type: front cover
    payload.push(0); // empty description
    payload.extend_from_slice(&bytes);
    let mut frame = Vec::new();
    frame.extend_from_slice(b"APIC");
    frame.extend_from_slice(&(payload.len() as u32).to_be_bytes());
    frame.extend_from_slice(&[0, 0]);
    frame.extend_from_slice(&payload);
    Some(frame)
}

/// Put the details in front of an MP3 as an ID3v2.3 tag.
fn tag_mp3(path: &Path, meta: &crate::project::ProjectMeta) -> Result<(), String> {
    let mut frames = Vec::new();
    let mut push = |id: &[u8; 4], value: &str| {
        let text = value.trim();
        if !text.is_empty() {
            frames.extend_from_slice(&id3_text(id, text));
        }
    };
    push(b"TIT2", &meta.title);
    push(b"TPE1", &meta.artist);
    push(b"TALB", &meta.album);
    push(b"TCON", &meta.genre);
    if !meta.cover.trim().is_empty() {
        if let Some(frame) = id3_cover(&meta.cover) {
            frames.extend_from_slice(&frame);
        }
    }
    if frames.is_empty() {
        return Ok(());
    }
    // The size is syncsafe: seven bits per byte.
    let size = frames.len() as u32;
    let mut tag = Vec::with_capacity(frames.len() + 10);
    tag.extend_from_slice(b"ID3");
    tag.extend_from_slice(&[3, 0]); // version 2.3
    tag.push(0); // no flags
    tag.extend_from_slice(&[
        ((size >> 21) & 0x7F) as u8,
        ((size >> 14) & 0x7F) as u8,
        ((size >> 7) & 0x7F) as u8,
        (size & 0x7F) as u8,
    ]);
    tag.extend_from_slice(&frames);
    let audio = std::fs::read(path).map_err(|e| format!("cannot read {}: {e}", path.display()))?;
    let mut out = tag;
    out.extend_from_slice(&audio);
    std::fs::write(path, &out).map_err(|e| format!("cannot write {}: {e}", path.display()))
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
    write_ogg_with(rendered, path, bitrate_kbps, &[])
}

/// Ogg Vorbis, with the project's details in the comment header when given.
fn write_ogg_with(
    rendered: &Rendered,
    path: &Path,
    bitrate_kbps: u32,
    comments: &[(String, String)],
) -> Result<(), String> {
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
    if !comments.is_empty() {
        builder
            .comment_tags(comments.iter().map(|(key, value)| (key.as_str(), value.as_str())))
            .map_err(|e| format!("vorbis comments: {e}"))?;
    }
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

#[cfg(test)]
mod meta_tests {
    use super::*;
    use crate::project::ProjectMeta;

    fn render() -> Rendered {
        let sample_rate = 44_100u32;
        let frames = 4_410usize;
        let mut samples = Vec::with_capacity(frames * 2);
        for i in 0..frames {
            let value = (i as f32 * 0.05).sin() * 0.2;
            samples.push(value);
            samples.push(value);
        }
        Rendered {
            samples,
            sample_rate,
            seconds: 0.1,
        }
    }

    fn details() -> ProjectMeta {
        ProjectMeta {
            title: "Night Bus".into(),
            artist: "Ziad Agam".into(),
            album: "Cairo Tapes".into(),
            genre: "Electronic".into(),
            cover: String::new(),
        }
    }

    #[test]
    fn a_wav_carries_the_details() {
        let dir = std::env::temp_dir().join("spicylab-meta-wav");
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("tagged.wav");
        encode_with_meta(&render(), &path, "wav", 16, 0, Some(&details())).unwrap();
        let bytes = std::fs::read(&path).unwrap();
        let head = String::from_utf8_lossy(&bytes[..bytes.len().min(2048)]).to_string();
        for (id, value) in [
            ("INAM", "Night Bus"),
            ("IART", "Ziad Agam"),
            ("IPRD", "Cairo Tapes"),
            ("IGNR", "Electronic"),
        ] {
            assert!(head.contains(id), "{id} is missing from the wav");
            assert!(head.contains(value), "{value} is missing from the wav");
        }
        // The header still says how long the file is, so it plays.
        let riff = u32::from_le_bytes([bytes[4], bytes[5], bytes[6], bytes[7]]) as usize;
        assert_eq!(riff + 8, bytes.len(), "the RIFF size does not match the file");
        // And the audio is still there after the tag.
        assert!(bytes.len() > 44 + 4_410 * 4);
    }

    #[test]
    fn an_mp3_carries_the_details_and_the_cover() {
        let dir = std::env::temp_dir().join("spicylab-meta-mp3");
        std::fs::create_dir_all(&dir).unwrap();
        let cover = dir.join("cover.png");
        std::fs::write(&cover, b"\x89PNG\r\n\x1a\n pretend this is a picture").unwrap();
        let mut meta = details();
        meta.cover = cover.display().to_string();
        let path = dir.join("tagged.mp3");
        encode_with_meta(&render(), &path, "mp3", 16, 192, Some(&meta)).unwrap();
        let bytes = std::fs::read(&path).unwrap();
        assert_eq!(&bytes[0..3], b"ID3", "no ID3 tag was written");
        let size = ((bytes[6] as usize) << 21)
            | ((bytes[7] as usize) << 14)
            | ((bytes[8] as usize) << 7)
            | bytes[9] as usize;
        let tag = &bytes[10..10 + size];
        assert!(tag.windows(4).any(|w| w == b"TIT2"), "no title frame");
        assert!(tag.windows(4).any(|w| w == b"APIC"), "no cover frame");
        let needle: Vec<u8> = "Night Bus"
            .encode_utf16()
            .flat_map(|unit| unit.to_le_bytes())
            .collect();
        assert!(
            tag.windows(needle.len()).any(|w| w == needle.as_slice()),
            "the title is not in the tag"
        );
        assert!(bytes.len() > 10 + size, "no audio after the tag");
    }

    #[test]
    fn a_project_without_details_writes_nothing_extra() {
        let dir = std::env::temp_dir().join("spicylab-meta-empty");
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("plain.wav");
        encode_with_meta(&render(), &path, "wav", 16, 0, Some(&ProjectMeta::default())).unwrap();
        let bytes = std::fs::read(&path).unwrap();
        assert!(!bytes.windows(4).any(|w| w == b"LIST"), "an empty tag was written");
    }
}
