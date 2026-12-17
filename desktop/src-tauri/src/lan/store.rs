//! Transfer storage for the LAN server.
//!
//! Incoming files: bytes are appended to `<partial>/<transferId>/<index>.part`. The length of that file
//! is the durable offset, so a restart or a dropped connection resumes from what is really on disk.
//! When the last byte arrives the file is hashed; on a match it is moved to the inbox under a name that
//! was claimed atomically. On a mismatch the partial file is deleted.
//!
//! Outgoing offers: the laptop chooses the source files. The phone only ever names an offer and file id;
//! it never supplies a path, so no client input reaches the filesystem path.
use crate::files::{safe_file_name, sha256_file, sha_matches};
use crate::lan::error::{LanError, LanResult};
use crate::lan::pairing::random_bytes;
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};
use tokio::{io::AsyncWriteExt, sync::Mutex};

pub const MAX_CHUNK_BYTES: u64 = 8 * 1024 * 1024;
pub const MAX_FILES: usize = 100;
pub const MAX_FILE_BYTES: u64 = 4 * 1024 * 1024 * 1024;

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum TransferState {
    /// Waiting for the laptop user to accept or decline. No bytes are accepted yet.
    Pending,
    Active,
    Completed,
    Cancelled,
    /// The laptop user declined, or the request was not answered in time.
    Declined,
}

/// How long an unanswered transfer request stays open before it is declined automatically.
pub const APPROVAL_TTL_SECS: u64 = 300;

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct IncomingFile {
    pub id: String,
    pub index: usize,
    /// Sanitised name as sent by the phone (policy applied).
    pub name: String,
    pub size: u64,
    pub sha256: String,
    /// Final leaf name in the inbox once verified.
    pub saved_as: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct IncomingTransfer {
    pub id: String,
    pub device_id: String,
    pub state: TransferState,
    pub files: Vec<IncomingFile>,
    pub created: u64,
}

#[derive(Clone, Debug)]
pub struct FileSpec {
    pub name: String,
    pub size: u64,
    pub sha256: String,
}

#[derive(Clone, Debug)]
pub struct OfferFile {
    pub id: String,
    pub name: String,
    pub size: u64,
    pub sha256: String,
    /// Chosen by the laptop when the offer is created. Never supplied by a client.
    pub path: PathBuf,
}

#[derive(Clone, Debug)]
pub struct Offer {
    pub id: String,
    pub device_id: String,
    pub files: Vec<OfferFile>,
    pub cancelled: bool,
}

#[derive(Debug, PartialEq, Eq)]
pub struct AppendOutcome {
    pub bytes_received: u64,
    pub complete: bool,
}

/// A transfer as the desktop UI shows it: state, names and bytes received so far.
#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct IncomingSnapshot {
    pub id: String,
    pub device_id: String,
    pub state: TransferState,
    pub created: u64,
    pub files: Vec<IncomingFileSnapshot>,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct IncomingFileSnapshot {
    pub id: String,
    pub name: String,
    pub size: u64,
    pub bytes_received: u64,
    pub saved_as: Option<String>,
}

/// An offer as the desktop UI shows it. The laptop's own paths are not included.
#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct OfferSnapshot {
    pub id: String,
    pub device_id: String,
    pub cancelled: bool,
    pub files: Vec<OfferFileSnapshot>,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct OfferFileSnapshot {
    pub id: String,
    pub name: String,
    pub size: u64,
}

#[derive(Default)]
struct Inner {
    incoming: HashMap<String, IncomingTransfer>,
    offers: HashMap<String, Offer>,
}

pub struct Store {
    inbox: PathBuf,
    partial_root: PathBuf,
    inner: Mutex<Inner>,
}

fn now_secs() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

fn new_id() -> String {
    hex::encode(random_bytes::<16>())
}

fn is_valid_sha256(s: &str) -> bool {
    s.len() == 64 && s.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

impl Store {
    pub fn new(inbox: PathBuf, partial_root: PathBuf) -> Self {
        Self { inbox, partial_root, inner: Mutex::new(Inner::default()) }
    }

    pub fn inbox(&self) -> &Path {
        &self.inbox
    }

    fn transfer_dir(&self, id: &str) -> PathBuf {
        self.partial_root.join(id)
    }

    fn part_path(&self, transfer_id: &str, index: usize) -> PathBuf {
        self.transfer_dir(transfer_id).join(format!("{index}.part"))
    }

    /// Ends a transfer: removes its partial bytes and keeps a manifest for history.
    /// The manifest holds names, sizes and states only, never tokens or paths.
    fn finish(&self, t: &IncomingTransfer) -> LanResult<()> {
        let _ = std::fs::remove_dir_all(self.transfer_dir(&t.id));
        self.persist(t)
    }

    fn persist(&self, t: &IncomingTransfer) -> LanResult<()> {
        let dir = self.transfer_dir(&t.id);
        std::fs::create_dir_all(&dir).map_err(|_| LanError::Storage)?;
        let json = serde_json::to_vec_pretty(t).map_err(|_| LanError::Storage)?;
        std::fs::write(dir.join("manifest.json"), json).map_err(|_| LanError::Storage)
    }

    /// Loads transfers after an application restart. Active ones resume; a request that was still
    /// waiting for approval cannot be answered by anyone any more, so it is declined. Finished ones are
    /// loaded for history. Returns how many transfers can still resume.
    pub async fn load_persisted(&self) -> LanResult<usize> {
        let mut inner = self.inner.lock().await;
        let entries = match std::fs::read_dir(&self.partial_root) {
            Ok(e) => e,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(0),
            Err(_) => return Err(LanError::Storage),
        };
        let mut resumable = 0;
        for entry in entries.flatten() {
            let manifest = entry.path().join("manifest.json");
            let Ok(bytes) = std::fs::read(&manifest) else { continue };
            let Ok(mut t) = serde_json::from_slice::<IncomingTransfer>(&bytes) else { continue };
            match t.state {
                TransferState::Active => resumable += 1,
                TransferState::Pending => {
                    t.state = TransferState::Declined;
                    self.finish(&t)?;
                }
                _ => {}
            }
            inner.incoming.insert(t.id.clone(), t);
        }
        Ok(resumable)
    }

    /// Declines pending requests that nobody answered within the approval window.
    fn sweep_pending(&self, inner: &mut Inner) {
        let now = now_secs();
        for t in inner.incoming.values_mut() {
            if t.state == TransferState::Pending && now.saturating_sub(t.created) >= APPROVAL_TTL_SECS {
                t.state = TransferState::Declined;
                let _ = self.finish(t);
            }
        }
    }

    /// Accepts a new incoming transfer after validating every file spec.
    pub async fn create_incoming(&self, device_id: &str, specs: Vec<FileSpec>) -> LanResult<IncomingTransfer> {
        if specs.is_empty() || specs.len() > MAX_FILES {
            return Err(LanError::BadRequest("invalid_file_count"));
        }
        let mut files = Vec::with_capacity(specs.len());
        for (index, spec) in specs.into_iter().enumerate() {
            if spec.size > MAX_FILE_BYTES {
                return Err(LanError::BadRequest("file_too_large"));
            }
            if !is_valid_sha256(&spec.sha256) {
                return Err(LanError::BadRequest("invalid_sha256"));
            }
            let name = safe_file_name(&spec.name).ok_or(LanError::BadRequest("invalid_file_name"))?;
            files.push(IncomingFile {
                id: new_id(),
                index,
                name,
                size: spec.size,
                sha256: spec.sha256.to_ascii_lowercase(),
                saved_as: None,
            });
        }
        let transfer = IncomingTransfer {
            id: new_id(),
            device_id: device_id.to_string(),
            state: TransferState::Pending,
            files,
            created: now_secs(),
        };
        let mut inner = self.inner.lock().await;
        self.sweep_pending(&mut inner);
        self.persist(&transfer)?;
        inner.incoming.insert(transfer.id.clone(), transfer.clone());
        Ok(transfer)
    }

    /// Returns a transfer only to the device that created it. Other devices get NotFound.
    pub async fn get_incoming(&self, device_id: &str, transfer_id: &str) -> LanResult<IncomingTransfer> {
        let inner = self.inner.lock().await;
        match inner.incoming.get(transfer_id) {
            Some(t) if t.device_id == device_id => Ok(t.clone()),
            _ => Err(LanError::NotFound),
        }
    }

    fn find_file<'a>(t: &'a IncomingTransfer, file_id: &str) -> LanResult<&'a IncomingFile> {
        t.files.iter().find(|f| f.id == file_id).ok_or(LanError::NotFound)
    }

    /// The durable offset: bytes already on disk for this file.
    pub async fn offset(&self, device_id: &str, transfer_id: &str, file_id: &str) -> LanResult<u64> {
        let t = self.get_incoming(device_id, transfer_id).await?;
        let f = Self::find_file(&t, file_id)?;
        if f.saved_as.is_some() {
            return Ok(f.size);
        }
        match std::fs::metadata(self.part_path(transfer_id, f.index)) {
            Ok(m) => Ok(m.len()),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(0),
            Err(_) => Err(LanError::Storage),
        }
    }

    /// Appends one chunk. The offset must equal the bytes already stored.
    pub async fn append(
        &self,
        device_id: &str,
        transfer_id: &str,
        file_id: &str,
        offset: u64,
        bytes: &[u8],
    ) -> LanResult<AppendOutcome> {
        let mut inner = self.inner.lock().await;
        self.sweep_pending(&mut inner);
        let t = match inner.incoming.get_mut(transfer_id) {
            Some(t) if t.device_id == device_id => t,
            _ => return Err(LanError::NotFound),
        };
        match t.state {
            TransferState::Active => {}
            TransferState::Pending => return Err(LanError::AwaitingApproval),
            TransferState::Declined => return Err(LanError::BadRequest("transfer_declined")),
            _ => return Err(LanError::BadRequest("transfer_not_active")),
        }
        let idx = t.files.iter().position(|f| f.id == file_id).ok_or(LanError::NotFound)?;
        if t.files[idx].saved_as.is_some() {
            return Err(LanError::BadRequest("file_already_complete"));
        }
        let (index, size, expected_sha) = (t.files[idx].index, t.files[idx].size, t.files[idx].sha256.clone());

        let part = self.part_path(transfer_id, index);
        let stored = match std::fs::metadata(&part) {
            Ok(m) => m.len(),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => 0,
            Err(_) => return Err(LanError::Storage),
        };
        if offset != stored {
            return Err(LanError::OffsetMismatch { bytes_received: stored });
        }
        if bytes.is_empty() {
            return Err(LanError::BadRequest("empty_chunk"));
        }
        if bytes.len() as u64 > MAX_CHUNK_BYTES {
            return Err(LanError::ChunkTooLarge);
        }
        let new_len = stored + bytes.len() as u64;
        if new_len > size {
            return Err(LanError::BadRequest("exceeds_declared_size"));
        }

        std::fs::create_dir_all(self.transfer_dir(transfer_id)).map_err(|_| LanError::Storage)?;
        let mut file = tokio::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(&part)
            .await
            .map_err(|_| LanError::Storage)?;
        file.write_all(bytes).await.map_err(|_| LanError::Storage)?;
        file.sync_data().await.map_err(|_| LanError::Storage)?;
        drop(file);

        if new_len < size {
            return Ok(AppendOutcome { bytes_received: new_len, complete: false });
        }

        // Last byte stored: verify the whole file before it is visible anywhere.
        let actual = sha256_file(&part).await.map_err(|_| LanError::Storage)?;
        if !sha_matches(&actual, &expected_sha) {
            let _ = std::fs::remove_file(&part);
            return Err(LanError::ChecksumMismatch);
        }
        let saved_as = self.claim_and_promote(&part, &t.files[idx].name)?;
        t.files[idx].saved_as = Some(saved_as);
        let all_done = t.files.iter().all(|f| f.saved_as.is_some());
        if all_done {
            t.state = TransferState::Completed;
            let snapshot = t.clone();
            self.finish(&snapshot)?;
        } else {
            let snapshot = t.clone();
            self.persist(&snapshot)?;
        }
        Ok(AppendOutcome { bytes_received: new_len, complete: true })
    }

    /// Moves a verified part file into the inbox under a name no other file has.
    /// The name is claimed with `create_new`, so two concurrent saves cannot pick the same path.
    fn claim_and_promote(&self, part: &Path, safe_name: &str) -> LanResult<String> {
        std::fs::create_dir_all(&self.inbox).map_err(|_| LanError::Storage)?;
        let (stem, ext) = match safe_name.rfind('.') {
            Some(i) if i > 0 => (&safe_name[..i], Some(&safe_name[i + 1..])),
            _ => (safe_name, None),
        };
        for n in 0u32.. {
            let leaf = match (n, ext) {
                (0, _) => safe_name.to_string(),
                (n, Some(e)) => format!("{stem} ({n}).{e}"),
                (n, None) => format!("{stem} ({n})"),
            };
            // A leaf from `safe_file_name` contains no separators; assert it anyway.
            if Path::new(&leaf).components().count() != 1 {
                return Err(LanError::Storage);
            }
            let target = self.inbox.join(&leaf);
            match std::fs::OpenOptions::new().write(true).create_new(true).open(&target) {
                Ok(_) => {
                    std::fs::rename(part, &target).map_err(|_| LanError::Storage)?;
                    return Ok(leaf);
                }
                Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
                Err(_) => return Err(LanError::Storage),
            }
        }
        Err(LanError::Storage)
    }

    pub async fn cancel_incoming(&self, device_id: &str, transfer_id: &str) -> LanResult<()> {
        let mut inner = self.inner.lock().await;
        let t = match inner.incoming.get_mut(transfer_id) {
            Some(t) if t.device_id == device_id => t,
            _ => return Err(LanError::NotFound),
        };
        if t.state == TransferState::Completed {
            return Err(LanError::BadRequest("transfer_completed"));
        }
        t.state = TransferState::Cancelled;
        let snapshot = t.clone();
        self.finish(&snapshot)?;
        Ok(())
    }

    /// Laptop-side cancel. Works on any device's transfer, because the decision belongs to the laptop user.
    pub async fn cancel_local(&self, transfer_id: &str) -> LanResult<()> {
        let mut inner = self.inner.lock().await;
        let t = inner.incoming.get_mut(transfer_id).ok_or(LanError::NotFound)?;
        if t.state == TransferState::Completed {
            return Err(LanError::BadRequest("transfer_completed"));
        }
        t.state = TransferState::Cancelled;
        let snapshot = t.clone();
        self.finish(&snapshot)?;
        Ok(())
    }

    /// Test-only: pretends a transfer was requested `secs` seconds ago, to test the approval window.
    #[cfg(test)]
    pub async fn backdate_for_test(&self, transfer_id: &str, secs: u64) {
        let mut inner = self.inner.lock().await;
        if let Some(t) = inner.incoming.get_mut(transfer_id) {
            t.created = t.created.saturating_sub(secs);
        }
    }

    /// The phone's view of one of its own transfers, so it can wait for approval.
    pub async fn status(&self, device_id: &str, transfer_id: &str) -> LanResult<TransferState> {
        let mut inner = self.inner.lock().await;
        self.sweep_pending(&mut inner);
        match inner.incoming.get(transfer_id) {
            Some(t) if t.device_id == device_id => Ok(t.state),
            _ => Err(LanError::NotFound),
        }
    }

    /// Laptop-side decision on a pending transfer. Accepting starts it; declining removes any partial data.
    pub async fn decide(&self, transfer_id: &str, accept: bool) -> LanResult<TransferState> {
        let mut inner = self.inner.lock().await;
        self.sweep_pending(&mut inner);
        let t = inner.incoming.get_mut(transfer_id).ok_or(LanError::NotFound)?;
        if t.state != TransferState::Pending {
            return Err(LanError::BadRequest("transfer_not_pending"));
        }
        if accept {
            t.state = TransferState::Active;
            let snapshot = t.clone();
            self.persist(&snapshot)?;
        } else {
            t.state = TransferState::Declined;
            let snapshot = t.clone();
            self.finish(&snapshot)?;
        }
        Ok(t.state)
    }

    /// All incoming transfers with byte counts read from disk, newest first.
    pub async fn incoming_snapshot(&self) -> Vec<IncomingSnapshot> {
        let mut inner = self.inner.lock().await;
        self.sweep_pending(&mut inner);
        let mut out = Vec::new();
        for t in inner.incoming.values() {
            let mut files = Vec::with_capacity(t.files.len());
            for f in &t.files {
                let bytes_received = if f.saved_as.is_some() {
                    f.size
                } else {
                    std::fs::metadata(self.part_path(&t.id, f.index)).map(|m| m.len()).unwrap_or(0)
                };
                files.push(IncomingFileSnapshot {
                    id: f.id.clone(),
                    name: f.name.clone(),
                    size: f.size,
                    bytes_received,
                    saved_as: f.saved_as.clone(),
                });
            }
            out.push(IncomingSnapshot {
                id: t.id.clone(),
                device_id: t.device_id.clone(),
                state: t.state,
                created: t.created,
                files,
            });
        }
        out.sort_by(|a, b| b.created.cmp(&a.created).then_with(|| a.id.cmp(&b.id)));
        out
    }

    /// Offers for the laptop UI. Paths are never included.
    pub async fn offers_snapshot(&self) -> Vec<OfferSnapshot> {
        let inner = self.inner.lock().await;
        let mut out: Vec<OfferSnapshot> = inner
            .offers
            .values()
            .map(|o| OfferSnapshot {
                id: o.id.clone(),
                device_id: o.device_id.clone(),
                cancelled: o.cancelled,
                files: o
                    .files
                    .iter()
                    .map(|f| OfferFileSnapshot { id: f.id.clone(), name: f.name.clone(), size: f.size })
                    .collect(),
            })
            .collect();
        out.sort_by(|a, b| a.id.cmp(&b.id));
        out
    }

    // ---- outgoing offers (laptop -> phone) ----

    /// Offers files from the laptop to one paired device. Paths are checked here: regular files only,
    /// not symlinks, within the size limit. Metadata returned to the phone excludes the path.
    pub async fn create_offer(&self, device_id: &str, paths: Vec<PathBuf>) -> LanResult<Offer> {
        if paths.is_empty() || paths.len() > MAX_FILES {
            return Err(LanError::BadRequest("invalid_file_count"));
        }
        let mut files = Vec::with_capacity(paths.len());
        for path in paths {
            let meta = std::fs::symlink_metadata(&path).map_err(|_| LanError::BadRequest("file_unavailable"))?;
            if !meta.is_file() || meta.len() > MAX_FILE_BYTES {
                return Err(LanError::BadRequest("file_not_offerable"));
            }
            let raw = path.file_name().and_then(|n| n.to_str()).ok_or(LanError::BadRequest("invalid_file_name"))?;
            let name = safe_file_name(raw).ok_or(LanError::BadRequest("invalid_file_name"))?;
            let sha256 = sha256_file(&path).await.map_err(|_| LanError::Storage)?;
            files.push(OfferFile { id: new_id(), name, size: meta.len(), sha256, path });
        }
        let offer = Offer { id: new_id(), device_id: device_id.to_string(), files, cancelled: false };
        self.inner.lock().await.offers.insert(offer.id.clone(), offer.clone());
        Ok(offer)
    }

    pub async fn list_offers(&self, device_id: &str) -> Vec<Offer> {
        let inner = self.inner.lock().await;
        inner.offers.values().filter(|o| o.device_id == device_id && !o.cancelled).cloned().collect()
    }

    pub async fn offer_file(&self, device_id: &str, offer_id: &str, file_id: &str) -> LanResult<OfferFile> {
        let inner = self.inner.lock().await;
        match inner.offers.get(offer_id) {
            Some(o) if o.device_id == device_id && !o.cancelled => o
                .files
                .iter()
                .find(|f| f.id == file_id)
                .cloned()
                .ok_or(LanError::NotFound),
            _ => Err(LanError::NotFound),
        }
    }

    pub async fn cancel_offer(&self, device_id: &str, offer_id: &str) -> LanResult<()> {
        let mut inner = self.inner.lock().await;
        match inner.offers.get_mut(offer_id) {
            Some(o) if o.device_id == device_id => {
                o.cancelled = true;
                Ok(())
            }
            _ => Err(LanError::NotFound),
        }
    }

    /// Laptop-side cancel of an offer.
    pub async fn cancel_offer_local(&self, offer_id: &str) -> LanResult<()> {
        let mut inner = self.inner.lock().await;
        let o = inner.offers.get_mut(offer_id).ok_or(LanError::NotFound)?;
        o.cancelled = true;
        Ok(())
    }

    /// Cancels everything a revoked device could still reach.
    pub async fn revoke_device(&self, device_id: &str) {
        let mut inner = self.inner.lock().await;
        for t in inner.incoming.values_mut().filter(|t| {
            t.device_id == device_id && matches!(t.state, TransferState::Active | TransferState::Pending)
        }) {
            t.state = TransferState::Cancelled;
            let _ = self.finish(t);
        }
        for o in inner.offers.values_mut().filter(|o| o.device_id == device_id) {
            o.cancelled = true;
        }
    }
}
