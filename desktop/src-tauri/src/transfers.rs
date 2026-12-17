//! Upload (sender) and download (receiver) loops against the transfer endpoints.
use crate::api::{client_authorization, ensure_ok, join_url, send_json};
use crate::error::{AppError, AppResult};
use crate::files::{next_chunk_len, parse_content_range_total, range_header, safe_file_name, sha256_file, sha_matches, unique_path};
use futures_util::StreamExt;
use reqwest::header::{AUTHORIZATION, CONTENT_TYPE, RANGE};
use serde::Serialize;
use serde_json::Value;
use std::io::SeekFrom;
use std::path::{Path, PathBuf};
use std::time::Duration;
use tauri::{AppHandle, Emitter};
use tokio::io::{AsyncReadExt, AsyncSeekExt, AsyncWriteExt};

pub const MAX_RETRIES: u32 = 6;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    pub transfer_id: String,
    pub file_id: String,
    pub bytes_done: u64,
    pub total: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase", tag = "outcome")]
pub enum UploadOutcome {
    /// Server reported every byte received for this file.
    Finished,
    /// Session was paused/cancelled/failed on the backend; the loop stopped without retrying.
    Stopped { status: String },
}

fn parse_u64(v: &Value) -> AppResult<u64> {
    match v {
        Value::String(s) => s.parse::<u64>().map_err(|_| AppError::msg("Server returned an invalid offset")),
        Value::Number(n) => n.as_u64().ok_or_else(|| AppError::msg("Server returned an invalid offset")),
        _ => Err(AppError::msg("Server returned an invalid offset")),
    }
}

fn emit(app: &AppHandle, p: Progress) {
    let _ = app.emit("transfer-progress", p);
}

/// Sends one file in <=8 MiB chunks at the server's current offset. Resumes after errors by re-reading the offset.
pub async fn upload_file(
    app: &AppHandle,
    http: &reqwest::Client,
    base: &str,
    transfer_id: &str,
    file_id: &str,
    path: &Path,
    size: u64,
) -> AppResult<UploadOutcome> {
    let auth = client_authorization()?;
    let mut file = tokio::fs::File::open(path).await?;
    let on_disk = file.metadata().await?.len();
    if on_disk != size {
        return Err(AppError::msg("File changed on disk since it was hashed; start the transfer again"));
    }
    let mut failures = 0u32;
    loop {
        let session = send_json(http, base, "GET", &format!("/transfers/{transfer_id}"), Some(auth.clone()), None).await?;
        ensure_ok(&session)?;
        let status = session.body["status"].as_str().unwrap_or("").to_string();
        if matches!(status.as_str(), "PAUSED" | "CANCELLED" | "FAILED") {
            return Ok(UploadOutcome::Stopped { status });
        }

        let off = send_json(http, base, "GET", &format!("/transfers/{transfer_id}/files/{file_id}/offset"), Some(auth.clone()), None).await?;
        ensure_ok(&off)?;
        let offset = parse_u64(&off.body["bytesReceived"])?;
        emit(app, Progress { transfer_id: transfer_id.into(), file_id: file_id.into(), bytes_done: offset, total: size });

        let len = next_chunk_len(offset, size);
        if len == 0 {
            return Ok(UploadOutcome::Finished);
        }
        file.seek(SeekFrom::Start(offset)).await?;
        let mut data = vec![0u8; len as usize];
        file.read_exact(&mut data).await?;

        let url = join_url(base, &format!("/transfers/{transfer_id}/files/{file_id}/chunks?offset={offset}"))?;
        let res = http
            .put(url)
            .header(AUTHORIZATION, &auth)
            .header(CONTENT_TYPE, "application/octet-stream")
            .body(data)
            .send()
            .await;
        match res {
            Ok(r) if r.status().is_success() => {
                failures = 0;
            }
            Ok(r) => {
                failures += 1;
                if failures > MAX_RETRIES {
                    return Err(AppError::msg(format!("Upload failed with status {}", r.status().as_u16())));
                }
                tokio::time::sleep(backoff(failures)).await;
            }
            Err(e) => {
                failures += 1;
                if failures > MAX_RETRIES {
                    return Err(AppError::from(e));
                }
                tokio::time::sleep(backoff(failures)).await;
            }
        }
    }
}

fn backoff(attempt: u32) -> Duration {
    Duration::from_millis(500u64.saturating_mul(1u64 << attempt.min(6)))
}

/// Downloads one verified file into `dest_dir`, resuming from a `.part` file if present.
/// The SHA-256 of the complete file must match the metadata before it is renamed into place.
pub async fn download_file(
    app: &AppHandle,
    http: &reqwest::Client,
    base: &str,
    transfer_id: &str,
    file_id: &str,
    name: &str,
    expected_size: u64,
    expected_sha: &str,
    dest_dir: &Path,
) -> AppResult<PathBuf> {
    let safe = safe_file_name(name).ok_or_else(|| AppError::msg("Server sent an unsafe file name"))?;
    if !dest_dir.is_dir() {
        return Err(AppError::msg("Destination folder does not exist"));
    }
    let auth = client_authorization()?;
    let part = dest_dir.join(format!(".nexora-{file_id}.part"));

    let mut offset = match tokio::fs::metadata(&part).await {
        Ok(m) => m.len(),
        Err(_) => 0,
    };
    if offset > expected_size {
        tokio::fs::remove_file(&part).await.ok();
        offset = 0;
    }

    if offset < expected_size {
        let url = join_url(base, &format!("/transfers/{transfer_id}/files/{file_id}/content"))?;
        let mut req = http.get(url).header(AUTHORIZATION, &auth);
        if let Some(r) = range_header(offset) {
            req = req.header(RANGE, r);
        }
        let resp = req.send().await?;
        let status = resp.status().as_u16();
        if status == 416 {
            // Our partial is not usable; start over next time.
            tokio::fs::remove_file(&part).await.ok();
            return Err(AppError::msg("Partial download was invalid and has been discarded; try again"));
        }
        if !resp.status().is_success() {
            return Err(AppError::msg(format!("Download failed with status {status}")));
        }
        // A 200 answer to a Range request means the server ignored it: restart the file.
        if status == 200 && offset > 0 {
            offset = 0;
        }
        if let Some(total) = resp.headers().get("content-range").and_then(|v| v.to_str().ok()).and_then(parse_content_range_total) {
            if total != expected_size {
                return Err(AppError::msg("Server size does not match file metadata"));
            }
        }
        let mut out = if offset == 0 {
            tokio::fs::File::create(&part).await?
        } else {
            tokio::fs::OpenOptions::new().append(true).open(&part).await?
        };
        let mut stream = resp.bytes_stream();
        while let Some(chunk) = stream.next().await {
            let bytes = chunk?;
            out.write_all(&bytes).await?;
            offset += bytes.len() as u64;
            emit(app, Progress { transfer_id: transfer_id.into(), file_id: file_id.into(), bytes_done: offset, total: expected_size });
        }
        out.flush().await?;
    }

    let on_disk = tokio::fs::metadata(&part).await?.len();
    if on_disk != expected_size {
        return Err(AppError::msg("Download incomplete; you can resume it later"));
    }
    let actual = sha256_file(&part).await?;
    if !sha_matches(&actual, expected_sha) {
        tokio::fs::remove_file(&part).await.ok();
        return Err(AppError::msg("Checksum mismatch: the downloaded file was discarded"));
    }
    let final_path = unique_path(dest_dir, &safe);
    tokio::fs::rename(&part, &final_path).await?;
    Ok(final_path)
}
