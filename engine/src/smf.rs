//! Standard MIDI Files: what SpicyLab reads on import and writes on export.
//!
//! Only the parts a sequencer needs: notes, tempo, part names and the tick
//! division. Times come back in beats, the unit the arrangement and the engine
//! already work in, so nothing is converted twice.

use std::collections::HashMap;

/// One note, in beats from the start of its part.
#[derive(Debug, Clone)]
pub struct SmfNote {
    pub pitch: u8,
    pub start: f64,
    pub length: f64,
    pub velocity: f32,
}

/// One part of the file. Parts that only carry tempo come back with no notes.
#[derive(Debug, Clone, Default)]
pub struct SmfTrack {
    pub name: String,
    pub notes: Vec<SmfNote>,
}

/// A whole file: its tempo map, its meter, and one entry per part.
#[derive(Debug, Clone)]
pub struct Smf {
    pub ppq: u16,
    /// The tempo at the top of the file.
    pub tempo: f64,
    /// Every later tempo change, as (beat, bpm), in order.
    pub tempo_changes: Vec<(f64, f64)>,
    /// The file's meter, as (numerator, denominator).
    pub time_sig: (u8, u8),
    pub tracks: Vec<SmfTrack>,
}

fn be16(data: &[u8], at: usize) -> u16 {
    ((data[at] as u16) << 8) | data[at + 1] as u16
}

fn be32(data: &[u8], at: usize) -> u32 {
    ((data[at] as u32) << 24)
        | ((data[at + 1] as u32) << 16)
        | ((data[at + 2] as u32) << 8)
        | data[at + 3] as u32
}

/// A variable-length number, the way every MIDI time and length is written.
fn read_vlq(data: &[u8], at: usize) -> Result<(u64, usize), String> {
    let mut value: u64 = 0;
    let mut used = 0usize;
    loop {
        let byte = *data
            .get(at + used)
            .ok_or_else(|| "a MIDI event is cut short".to_string())?;
        value = (value << 7) | (byte & 0x7F) as u64;
        used += 1;
        if byte & 0x80 == 0 {
            return Ok((value, used));
        }
        if used >= 8 {
            return Err("a MIDI timing value runs on for too long".to_string());
        }
    }
}

fn close_note(
    open: &mut HashMap<(u8, u8), (u64, f32)>,
    channel: u8,
    pitch: u8,
    tick: u64,
    ppq: f64,
    out: &mut SmfTrack,
) {
    if let Some((start, velocity)) = open.remove(&(channel, pitch)) {
        let length = ((tick.saturating_sub(start)) as f64 / ppq).max(0.05);
        out.notes.push(SmfNote {
            pitch,
            start: start as f64 / ppq,
            length,
            velocity,
        });
    }
}

fn parse_track(
    data: &[u8],
    ppq: f64,
    tempo: &mut Option<f64>,
    changes: &mut Vec<(f64, f64)>,
    sig: &mut Option<(u8, u8)>,
    out: &mut SmfTrack,
) -> Result<(), String> {
    let mut at = 0usize;
    let mut tick: u64 = 0;
    let mut running: u8 = 0;
    let mut open: HashMap<(u8, u8), (u64, f32)> = HashMap::new();
    while at < data.len() {
        let (delta, used) = read_vlq(data, at)?;
        at += used;
        tick += delta;
        if at >= data.len() {
            break;
        }
        let mut status = data[at];
        if status < 0x80 {
            // Running status: the last channel message repeats, and this byte
            // is already its first piece of data.
            if running == 0 {
                return Err("a MIDI event is missing its status".to_string());
            }
            status = running;
        } else {
            at += 1;
            if status < 0xF0 {
                running = status;
            }
        }
        match status & 0xF0 {
            0x80 => {
                if at + 2 > data.len() {
                    break;
                }
                let pitch = data[at];
                at += 2;
                close_note(&mut open, status & 0x0F, pitch, tick, ppq, out);
            }
            0x90 => {
                if at + 2 > data.len() {
                    break;
                }
                let pitch = data[at];
                let velocity = data[at + 1];
                at += 2;
                if velocity == 0 {
                    close_note(&mut open, status & 0x0F, pitch, tick, ppq, out);
                } else {
                    open.insert(
                        (status & 0x0F, pitch),
                        (tick, velocity as f32 / 127.0),
                    );
                }
            }
            0xA0 | 0xB0 | 0xE0 => {
                at += 2;
            }
            0xC0 | 0xD0 => {
                at += 1;
            }
            _ => {
                if status == 0xFF {
                    if at >= data.len() {
                        break;
                    }
                    let kind = data[at];
                    at += 1;
                    let (len, used) = read_vlq(data, at)?;
                    at += used;
                    let end = (at + len as usize).min(data.len());
                    let payload = &data[at..end];
                    at = end;
                    match kind {
                        0x51 if payload.len() >= 3 => {
                            let micros = ((payload[0] as u32) << 16)
                                | ((payload[1] as u32) << 8)
                                | payload[2] as u32;
                            if micros > 0 {
                                let bpm = 60_000_000.0 / micros as f64;
                                if tempo.is_none() {
                                    *tempo = Some(bpm);
                                } else {
                                    // A change part way in: kept, so the map
                                    // survives the round trip.
                                    changes.push((tick as f64 / ppq, bpm));
                                }
                            }
                        }
                        0x58 if payload.len() >= 2 => {
                            if sig.is_none() {
                                let num = payload[0].max(1);
                                let den = 1u8.checked_shl(payload[1] as u32).unwrap_or(4);
                                *sig = Some((num, den));
                            }
                        }
                        0x03 if out.name.is_empty() => {
                            out.name = String::from_utf8_lossy(payload).trim().to_string();
                        }
                        _ => {}
                    }
                } else if status == 0xF0 || status == 0xF7 {
                    let (len, used) = read_vlq(data, at)?;
                    at += used + len as usize;
                } else {
                    break;
                }
            }
        }
    }
    // A note still held when the part ends stops where the part ends.
    for ((channel, pitch), (start, velocity)) in open.into_iter() {
        let length = ((tick.saturating_sub(start)) as f64 / ppq).max(0.05);
        out.notes.push(SmfNote {
            pitch,
            start: start as f64 / ppq,
            length,
            velocity,
        });
        let _ = channel;
    }
    Ok(())
}

/// Read a MIDI file. Every part is returned, including the ones with no notes.
pub fn parse(bytes: &[u8]) -> Result<Smf, String> {
    if bytes.len() < 14 || &bytes[0..4] != b"MThd" {
        return Err("this is not a MIDI file: it does not start with a MIDI header".to_string());
    }
    let header_len = be32(bytes, 4) as usize;
    if header_len < 6 || bytes.len() < 8 + header_len {
        return Err("the MIDI header is cut short".to_string());
    }
    let division = be16(bytes, 12);
    if division & 0x8000 != 0 {
        return Err("this MIDI file is timed in film frames, which this app does not read".to_string());
    }
    let ppq = division & 0x7FFF;
    if ppq == 0 {
        return Err("this MIDI file has no ticks per beat".to_string());
    }
    let mut at = 8 + header_len;
    let mut tempo: Option<f64> = None;
    let mut changes: Vec<(f64, f64)> = Vec::new();
    let mut sig: Option<(u8, u8)> = None;
    let mut tracks: Vec<SmfTrack> = Vec::new();
    while at + 8 <= bytes.len() {
        let len = be32(bytes, at + 4) as usize;
        let start = at + 8;
        if start + len > bytes.len() {
            break;
        }
        if &bytes[at..at + 4] == b"MTrk" {
            let mut track = SmfTrack::default();
            parse_track(
                &bytes[start..start + len],
                ppq as f64,
                &mut tempo,
                &mut changes,
                &mut sig,
                &mut track,
            )?;
            track.notes.sort_by(|a, b| {
                a.start
                    .partial_cmp(&b.start)
                    .unwrap_or(std::cmp::Ordering::Equal)
            });
            tracks.push(track);
        }
        at = start + len;
    }
    if tracks.is_empty() {
        return Err("this MIDI file has no parts in it".to_string());
    }
    changes.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap_or(std::cmp::Ordering::Equal));
    Ok(Smf {
        ppq,
        tempo: tempo.unwrap_or(120.0),
        tempo_changes: changes,
        time_sig: sig.unwrap_or((4, 4)),
        tracks,
    })
}

fn push_u16(out: &mut Vec<u8>, value: u16) {
    out.push((value >> 8) as u8);
    out.push(value as u8);
}

fn push_u32(out: &mut Vec<u8>, value: u32) {
    out.push((value >> 24) as u8);
    out.push((value >> 16) as u8);
    out.push((value >> 8) as u8);
    out.push(value as u8);
}

fn push_vlq(out: &mut Vec<u8>, mut value: u64) {
    let mut bytes = [0u8; 10];
    let mut count = 0usize;
    loop {
        bytes[count] = (value & 0x7F) as u8;
        count += 1;
        value >>= 7;
        if value == 0 {
            break;
        }
    }
    for index in (0..count).rev() {
        let mut byte = bytes[index];
        if index > 0 {
            byte |= 0x80;
        }
        out.push(byte);
    }
}

fn push_chunk(out: &mut Vec<u8>, body: &[u8]) {
    out.extend_from_slice(b"MTrk");
    push_u32(out, body.len() as u32);
    out.extend_from_slice(body);
}

/// Write a MIDI file: one part for the tempo and the time signature, then one
/// part per track that has notes in it.
pub fn write(smf: &Smf) -> Vec<u8> {
    let ppq = if smf.ppq == 0 { 960 } else { smf.ppq };
    let with_notes: Vec<&SmfTrack> = smf
        .tracks
        .iter()
        .filter(|track| !track.notes.is_empty())
        .collect();

    let mut out = Vec::new();
    out.extend_from_slice(b"MThd");
    push_u32(&mut out, 6);
    push_u16(&mut out, 1);
    push_u16(&mut out, (with_notes.len() + 1) as u16);
    push_u16(&mut out, ppq);

    // The conductor part: the name, every tempo in the map, the meter, and the
    // end. Events are written in tick order, so a tempo change lands where it
    // belongs and the map survives a round trip.
    let mut marks: Vec<(u64, u32, Vec<u8>)> = Vec::new();
    let mut name_event = vec![0xFF, 0x03, 8];
    name_event.extend_from_slice(b"SpicyLab");
    marks.push((0, 0, name_event));

    let mut changes = smf.tempo_changes.clone();
    changes.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap_or(std::cmp::Ordering::Equal));
    if changes.first().map(|c| c.0 > 0.001).unwrap_or(true) {
        changes.insert(0, (0.0, smf.tempo));
    }
    let mut placed: Vec<u64> = Vec::new();
    for (index, (beat, bpm)) in changes.into_iter().enumerate() {
        let tick = (beat.max(0.0) * ppq as f64).round() as u64;
        if placed.last().map(|last| *last == tick).unwrap_or(false) {
            continue;
        }
        placed.push(tick);
        let micros = (60_000_000.0 / bpm.max(1.0)).round() as u32;
        marks.push((
            tick,
            1 + index as u32,
            vec![
                0xFF,
                0x51,
                0x03,
                (micros >> 16) as u8,
                (micros >> 8) as u8,
                micros as u8,
            ],
        ));
    }

    let (numerator, denominator) = smf.time_sig;
    let den_pow = (denominator.max(1) as f64).log2().round().clamp(0.0, 6.0) as u8;
    marks.push((
        0,
        u32::MAX - 1,
        vec![0xFF, 0x58, 0x04, numerator.max(1), den_pow, 0x18, 0x08],
    ));
    marks.push((0, u32::MAX, vec![0xFF, 0x2F, 0x00]));
    marks.sort_by_key(|(tick, order, _)| (*tick, *order));

    let mut conductor: Vec<u8> = Vec::new();
    let mut last_tick = 0u64;
    for (tick, _, bytes) in marks {
        push_vlq(&mut conductor, tick.saturating_sub(last_tick));
        last_tick = tick;
        conductor.extend_from_slice(&bytes);
    }
    push_chunk(&mut out, &conductor);

    for track in with_notes {
        let mut body: Vec<u8> = Vec::new();
        let name = if track.name.is_empty() {
            "Part".to_string()
        } else {
            track.name.clone()
        };
        let name_bytes = name.as_bytes();
        let cut = name_bytes.len().min(120);
        push_vlq(&mut body, 0);
        body.push(0xFF);
        body.push(0x03);
        body.push(cut as u8);
        body.extend_from_slice(&name_bytes[..cut]);

        // Every note is a note on and a note off. At the same tick the off is
        // written first, so a repeated note is never left hanging.
        let mut events: Vec<(u64, u8, [u8; 3])> = Vec::new();
        for note in track.notes.iter() {
            let start = note.start.max(0.0);
            let on = (start * ppq as f64).round() as u64;
            let off = ((start + note.length.max(0.01)) * ppq as f64).round() as u64;
            let velocity = (note.velocity.clamp(0.0, 1.0) * 127.0).round().clamp(1.0, 127.0) as u8;
            events.push((off.max(on + 1), 0, [0x80, note.pitch & 0x7F, 0x40]));
            events.push((on, 1, [0x90, note.pitch & 0x7F, velocity]));
        }
        events.sort_by_key(|(tick, order, _)| (*tick, *order));
        let mut last = 0u64;
        for (tick, _, bytes) in events {
            push_vlq(&mut body, tick.saturating_sub(last));
            body.extend_from_slice(&bytes);
            last = tick;
        }
        push_vlq(&mut body, 0);
        body.extend_from_slice(&[0xFF, 0x2F, 0x00]);
        push_chunk(&mut out, &body);
    }
    out
}

#[cfg(test)]
mod round_trip {
    use super::*;

    /// A file written with a tempo change and a 3/4 meter must read back with
    /// the same map and the same meter, not one tempo and 4/4.
    #[test]
    fn keeps_the_tempo_map_and_the_meter() {
        let smf = Smf {
            ppq: 960,
            tempo: 120.0,
            tempo_changes: vec![(8.0, 90.0), (16.0, 140.0)],
            time_sig: (3, 4),
            tracks: vec![SmfTrack {
                name: "Part".to_string(),
                notes: vec![SmfNote {
                    pitch: 60,
                    start: 0.0,
                    length: 1.0,
                    velocity: 0.8,
                }],
            }],
        };
        let bytes = write(&smf);
        let back = parse(&bytes).expect("the file reads back");
        assert_eq!(back.time_sig, (3, 4));
        assert!((back.tempo - 120.0).abs() < 0.01, "top tempo {}", back.tempo);
        assert_eq!(back.tempo_changes.len(), 2, "changes {:?}", back.tempo_changes);
        assert!((back.tempo_changes[0].0 - 8.0).abs() < 0.001);
        assert!((back.tempo_changes[0].1 - 90.0).abs() < 0.01);
        assert!((back.tempo_changes[1].0 - 16.0).abs() < 0.001);
        assert!((back.tempo_changes[1].1 - 140.0).abs() < 0.01);
        assert_eq!(back.tracks.iter().filter(|t| !t.notes.is_empty()).count(), 1);
    }
}
