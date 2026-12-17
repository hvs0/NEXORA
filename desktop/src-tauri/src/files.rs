//! Pure file helpers: chunk planning, HTTP Range math, safe names and streaming SHA-256.
//! Kept free of Tauri types so they can be unit tested with `cargo test`.

use sha2::{Digest, Sha256};
use std::io;
use std::path::{Path, PathBuf};
use tokio::io::AsyncReadExt;

/// Hard upper bound for one upload chunk. Must match the backend's MAX_CHUNK_BYTES (8 MiB).
pub const MAX_CHUNK_BYTES: u64 = 8 * 1024 * 1024;

/// Length of the next upload chunk starting at `offset`, capped at MAX_CHUNK_BYTES.
/// Returns 0 when the offset is at or past the end of the file.
pub fn next_chunk_len(offset: u64, total: u64) -> u64 {
    if offset >= total {
        0
    } else {
        (total - offset).min(MAX_CHUNK_BYTES)
    }
}

/// `Range` header value for resuming a download at `offset`. None means start from the beginning.
pub fn range_header(offset: u64) -> Option<String> {
    if offset == 0 {
        None
    } else {
        Some(format!("bytes={offset}-"))
    }
}

/// Parses the total size from a `Content-Range: bytes start-end/total` header.
pub fn parse_content_range_total(value: &str) -> Option<u64> {
    // Only the satisfied-range form `bytes start-end/total` is accepted; `bytes */total` is not.
    let (span, total) = value.trim().strip_prefix("bytes ")?.split_once('/')?;
    let (start, end) = span.split_once('-')?;
    start.trim().parse::<u64>().ok()?;
    end.trim().parse::<u64>().ok()?;
    total.trim().parse::<u64>().ok()
}

/// Reduces a name from the server to a bare file name. Rejects anything that could escape the folder.
/// Implements docs/security/filename-policy.md. Must match backend `safeFileName`; both are checked
/// against packages/shared-types/test-vectors/filenames.json.
pub fn safe_file_name(name: &str) -> Option<String> {
    const MAX_NAME_BYTES: usize = 255;
    const MAX_INPUT_CHARS: usize = 4096;

    let input = name.trim();
    if input.is_empty() || input.chars().count() > MAX_INPUT_CHARS {
        return None;
    }
    // A colon introduces Windows drive prefixes and alternate data streams: reject, do not rewrite.
    // Control characters are C0 and DEL only, matching the backend.
    if input.contains(':') || input.chars().any(|c| c < ' ' || c == '\u{7f}') {
        return None;
    }
    // Keep only the last path component; directory parts are dropped.
    let leaf = input.rsplit(|c| c == '/' || c == '\\').next()?;
    let mut out: String = leaf
        .chars()
        .map(|c| if matches!(c, '<' | '>' | '"' | '|' | '?' | '*') { '_' } else { c })
        .collect();
    while out.ends_with('.') || out.ends_with(' ') {
        out.pop();
    }
    if out.is_empty() || out == "." || out == ".." {
        return None;
    }
    let base = out.split('.').next().unwrap_or("").to_ascii_lowercase();
    if is_reserved_device(&base) {
        out.insert(0, '_');
    }
    Some(cap_bytes(out, MAX_NAME_BYTES))
}

fn is_reserved_device(base: &str) -> bool {
    matches!(base, "con" | "prn" | "aux" | "nul")
        || (base.len() == 4 && (base.starts_with("com") || base.starts_with("lpt")) && matches!(base.as_bytes()[3], b'1'..=b'9'))
}

/// Cuts the stem (never the extension) so the UTF-8 length is at most `max` bytes.
fn cap_bytes(name: String, max: usize) -> String {
    if name.len() <= max {
        return name;
    }
    let (stem, ext) = match name.rfind('.') {
        Some(i) if i > 0 => (&name[..i], &name[i..]),
        _ => (&name[..], ""),
    };
    let budget = max.saturating_sub(ext.len());
    let mut cut = 0;
    for (i, ch) in stem.char_indices() {
        let end = i + ch.len_utf8();
        if end > budget {
            break;
        }
        cut = end;
    }
    format!("{}{}", &stem[..cut], ext)
}

#[cfg(test)]
mod filename_vector_tests {
    use super::safe_file_name;

    #[test]
    fn matches_shared_vectors() {
        let raw = include_str!("../../../packages/shared-types/test-vectors/filenames.json");
        let doc: serde_json::Value = serde_json::from_str(raw).expect("vectors parse");
        let vectors = doc["vectors"].as_array().expect("vectors array");
        assert!(vectors.len() >= 20, "expected the full shared vector set");
        for v in vectors {
            let input = v["input"].as_str().expect("input");
            let expected = v["expected"].as_str();
            assert_eq!(safe_file_name(input).as_deref(), expected, "input {:?}", input);
        }
    }
}

/// Returns `dir/name`, or `dir/stem (n).ext` when that path already exists, so nothing is overwritten.
pub fn unique_path(dir: &Path, name: &str) -> PathBuf {
    let candidate = dir.join(name);
    if !candidate.exists() {
        return candidate;
    }
    let path = Path::new(name);
    let stem = path.file_stem().and_then(|s| s.to_str()).unwrap_or(name);
    let ext = path.extension().and_then(|s| s.to_str());
    for n in 1u32.. {
        let next = match ext {
            Some(e) => format!("{stem} ({n}).{e}"),
            None => format!("{stem} ({n})"),
        };
        let p = dir.join(next);
        if !p.exists() {
            return p;
        }
    }
    unreachable!("u32 range exhausted")
}

/// Streams a file through SHA-256 with a fixed buffer, so large files never load into memory.
pub async fn sha256_file(path: &Path) -> io::Result<String> {
    let mut file = tokio::fs::File::open(path).await?;
    let mut hasher = Sha256::new();
    let mut buf = vec![0u8; 1024 * 1024];
    loop {
        let n = file.read(&mut buf).await?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    Ok(hex::encode(hasher.finalize()))
}

/// Case-insensitive comparison of two hex digests.
pub fn sha_matches(actual: &str, expected: &str) -> bool {
    actual.eq_ignore_ascii_case(expected)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn chunk_len_is_capped_at_8_mib() {
        let total = 20 * 1024 * 1024;
        assert_eq!(next_chunk_len(0, total), MAX_CHUNK_BYTES);
        assert_eq!(next_chunk_len(16 * 1024 * 1024, total), 4 * 1024 * 1024);
    }

    #[test]
    fn chunk_len_handles_edges() {
        assert_eq!(next_chunk_len(0, 0), 0);
        assert_eq!(next_chunk_len(10, 10), 0);
        assert_eq!(next_chunk_len(11, 10), 0);
        assert_eq!(next_chunk_len(0, 1), 1);
        assert_eq!(next_chunk_len(MAX_CHUNK_BYTES, MAX_CHUNK_BYTES), 0);
    }

    #[test]
    fn chunks_cover_file_exactly() {
        let total = 3 * MAX_CHUNK_BYTES + 17;
        let mut offset = 0;
        let mut count = 0;
        while offset < total {
            offset += next_chunk_len(offset, total);
            count += 1;
        }
        assert_eq!(offset, total);
        assert_eq!(count, 4);
    }

    #[test]
    fn range_header_for_resume() {
        assert_eq!(range_header(0), None);
        assert_eq!(range_header(4096).as_deref(), Some("bytes=4096-"));
    }

    #[test]
    fn content_range_total_parses() {
        assert_eq!(parse_content_range_total("bytes 0-99/1000"), Some(1000));
        assert_eq!(parse_content_range_total("bytes */1000"), None);
        assert_eq!(parse_content_range_total("garbage"), None);
    }

    #[test]
    fn safe_names_reject_traversal() {
        assert_eq!(safe_file_name("photo.jpg").as_deref(), Some("photo.jpg"));
        assert_eq!(safe_file_name("../../etc/passwd").as_deref(), Some("passwd"));
        assert_eq!(safe_file_name("..").as_deref(), None);
        assert_eq!(safe_file_name("").as_deref(), None);
        assert_eq!(safe_file_name("bad\u{0007}.txt").as_deref(), None);
        assert_eq!(safe_file_name("C:evil.exe").as_deref(), None);
    }

    #[test]
    fn unique_path_avoids_overwrite() {
        let dir = tempfile::tempdir().unwrap();
        let first = unique_path(dir.path(), "a.txt");
        assert_eq!(first.file_name().unwrap(), "a.txt");
        std::fs::write(&first, b"x").unwrap();
        let second = unique_path(dir.path(), "a.txt");
        assert_eq!(second.file_name().unwrap(), "a (1).txt");
        std::fs::write(&second, b"y").unwrap();
        assert_eq!(unique_path(dir.path(), "a.txt").file_name().unwrap(), "a (2).txt");
    }

    #[tokio::test]
    async fn sha256_matches_known_vector() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("abc.bin");
        std::fs::write(&p, b"abc").unwrap();
        assert_eq!(
            sha256_file(&p).await.unwrap(),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
    }

    #[tokio::test]
    async fn sha256_streams_across_buffer_boundary() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("big.bin");
        let data = vec![7u8; 2 * 1024 * 1024 + 3];
        std::fs::write(&p, &data).unwrap();
        let expected = hex::encode(Sha256::digest(&data));
        assert_eq!(sha256_file(&p).await.unwrap(), expected);
        assert!(sha_matches(&expected.to_uppercase(), &expected));
    }
}
