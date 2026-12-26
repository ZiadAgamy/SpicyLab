//! The single-file project format.
//!
//! A normal `.spicy` project is JSON with the samples kept in a folder beside
//! it. This packs the same project and every sample into one file, so a song
//! can be moved, mailed or backed up on its own.
//!
//! Layout:
//!
//! ```text
//! "SPICYPACK1\n"          11 bytes of magic
//! u32 (little endian)     length of the JSON that follows
//! JSON                    the project, plus where each sample sits
//! bytes                   the sample files, back to back
//! ```
//!
//! The samples are stored exactly as they were imported, so opening a packed
//! file gives back the same audio, not a re-encoded copy.

use std::path::Path;

use serde::{Deserialize, Serialize};

use crate::project::Project;

pub const MAGIC: &[u8] = b"SPICYPACK1\n";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Blob {
    pub media_id: String,
    pub offset: u64,
    pub length: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct Container {
    project: Project,
    blobs: Vec<Blob>,
}

/// Is this file a packed project rather than plain JSON?
pub fn is_packed(bytes: &[u8]) -> bool {
    bytes.starts_with(MAGIC)
}

/// Write `project` and the bytes of every sample it uses into one file.
///
/// `contents` supplies each sample's bytes by media id; a sample with no bytes
/// available is left out and keeps its path, so a missing file still opens as a
/// missing file instead of vanishing.
pub fn write(path: &Path, project: &Project, contents: &[(String, Vec<u8>)]) -> Result<(), String> {
    let mut blobs = Vec::new();
    let mut body: Vec<u8> = Vec::new();
    for (media_id, bytes) in contents {
        blobs.push(Blob {
            media_id: media_id.clone(),
            offset: body.len() as u64,
            length: bytes.len() as u64,
        });
        body.extend_from_slice(bytes);
    }
    let container = Container {
        project: project.clone(),
        blobs,
    };
    let json = serde_json::to_vec(&container).map_err(|e| e.to_string())?;
    let mut out = Vec::with_capacity(MAGIC.len() + 4 + json.len() + body.len());
    out.extend_from_slice(MAGIC);
    out.extend_from_slice(&(json.len() as u32).to_le_bytes());
    out.extend_from_slice(&json);
    out.extend_from_slice(&body);
    std::fs::write(path, out).map_err(|e| format!("cannot write {}: {e}", path.display()))
}

/// Read a packed project back, with each sample's bytes.
pub fn read(path: &Path) -> Result<(Project, Vec<(String, Vec<u8>)>), String> {
    let raw = std::fs::read(path).map_err(|e| format!("cannot read {}: {e}", path.display()))?;
    if !is_packed(&raw) {
        return Err(format!("{} is not a single-file project", path.display()));
    }
    let start = MAGIC.len();
    if raw.len() < start + 4 {
        return Err("the file is cut short".to_string());
    }
    let mut length = [0u8; 4];
    length.copy_from_slice(&raw[start..start + 4]);
    let json_len = u32::from_le_bytes(length) as usize;
    let json_start = start + 4;
    let json_end = json_start
        .checked_add(json_len)
        .filter(|end| *end <= raw.len())
        .ok_or_else(|| "the file is cut short".to_string())?;
    let container: Container = serde_json::from_slice(&raw[json_start..json_end])
        .map_err(|e| format!("{} is damaged: {e}", path.display()))?;
    let body = &raw[json_end..];
    let mut contents = Vec::new();
    for blob in &container.blobs {
        let from = blob.offset as usize;
        let to = from.saturating_add(blob.length as usize);
        if to <= body.len() {
            contents.push((blob.media_id.clone(), body[from..to].to_vec()));
        }
    }
    Ok((container.project, contents))
}
