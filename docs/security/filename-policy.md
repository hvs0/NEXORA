# File name policy

Applies to every file name that arrives from a client and is used for display, for download headers, or on disk. Enforced by:

- Backend: `backend/src/modules/transfers/safe-file-name.ts` (`safeFileName`)
- Desktop: `desktop/src-tauri/src/files.rs` (`safe_file_name`)

Both must produce identical results. The shared vectors in `packages/shared-types/test-vectors/filenames.json` are run by the backend unit tests and the desktop Rust tests. A change to the policy means changing the vectors, and both implementations must pass them.

## Rules, in order

1. **Trim** leading and trailing whitespace. Empty after trimming → **reject**.
2. **Length of input** above 4096 characters → **reject**.
3. **Colon or control characters** anywhere in the input (`:` and bytes U+0000–U+001F and U+007F) → **reject**. A colon introduces Windows drive prefixes (`C:x`) and alternate data streams (`name:stream`), so the name is refused rather than rewritten.
4. **Leaf name:** keep only the last component after splitting on `/` and `\`. Directory parts are dropped, not rejected: `../../etc/passwd` becomes `passwd`.
5. **Leaf `""`, `.` or `..`** → **reject**.
6. **Forbidden characters** `< > " | ? *` are replaced with `_`.
7. **Trailing dots and spaces** are removed (Windows does not allow them). If nothing remains → **reject**.
8. **Reserved device names** (`CON`, `PRN`, `AUX`, `NUL`, `COM1`–`COM9`, `LPT1`–`LPT9`), matched case-insensitively on the part before the first dot, get a leading `_`. Example: `CON.txt` → `_CON.txt`.
9. **Length** is capped at **255 UTF-8 bytes**. The extension is kept and the stem is cut on a character boundary.
10. Internal whitespace is preserved (no collapsing).

## Examples

| Input | Result |
|---|---|
| `holiday photo.jpg` | `holiday photo.jpg` |
| `../../etc/passwd` | `passwd` |
| `a<b>c|d?e*f.txt` | `a_b_c_d_e_f.txt` |
| `CON.txt` | `_CON.txt` |
| `name. ` | `name` |
| `C:evil.exe` | rejected (colon) |
| `bad` followed by a NUL byte, then `name.pdf` | rejected (control character) |
| `..` / `....` | rejected |

## Where rejection is reported

- Backend: `400 Bad Request` with message `File name is not allowed` (or `File name is required` for empty input). Rejected names never reach the database or disk.
- Desktop: the download is refused with `Server sent an unsafe file name` before any file is created.

## Changes from earlier behaviour

- **Backend** previously replaced `:` with `_` and collapsed runs of whitespace. Now `:` and control characters are rejected, and whitespace is kept. Clients that send names containing colons will receive 400 on transfer creation.
- **Desktop** previously kept `< > " | ? *` and trailing dots and spaces. Now those characters are replaced and trailing dots and spaces are stripped, matching the backend.

Storage paths never use the client name. Files are stored under UUID-based paths (see `transfer-storage.service.ts`), so the policy protects display and download headers, not the on-disk location.
