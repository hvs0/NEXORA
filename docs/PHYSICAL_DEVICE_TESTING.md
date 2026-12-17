# Physical Device Testing Guide (Android phone + Windows laptop)

**Status: not yet run.** Nothing in this guide has been verified on hardware. Several steps describe Android screens and laptop UI that are **not built yet** (the Android LAN client and the desktop pairing screen). Treat those steps as acceptance criteria for the next milestone, not as instructions that work today. Record each result in the table at the end with the date, device models, OS versions, and app build. A step counts only when it has been performed and its result recorded.

## What you need

- One Android phone, Android 8.0 or newer (minSdk 26), with Wi-Fi and a screen lock.
- One Windows 10 or 11 laptop on the same Wi-Fi network as the phone.
- The NEXORA desktop build from `desktop/` (run `npm run tauri dev` or install the build once the installer exists).
- The NEXORA Android debug APK, built from `mobile-android/` (`./gradlew assembleDebug`).
- A few test files: a 2 MB photo, a 100 MB file, and a 1 GB file (`fsutil file createnew test1g.bin 1073741824` on Windows creates a 1 GB file of zeros; use random data if you want stronger checks).
- A way to compute SHA-256 on both ends. On Windows: `certutil -hashfile <file> SHA256`. On Android, use the app's displayed hash, or a file manager app that shows SHA-256.

## Before you start

1. Confirm both devices are on the **same** Wi-Fi network (not a guest network; the phone must not be on mobile data).
2. Disable VPN on both devices. A VPN can change routing.
3. On the laptop, allow NEXORA through Windows Firewall on private networks when prompted. Without this the phone cannot connect.
4. Note the laptop's IPv4 address: `ipconfig` → Wireless LAN adapter → IPv4 Address.

## Test 1: Discovery

1. Start the LAN service on the laptop from the desktop app.
2. On the phone, open NEXORA and go to Pair → Find nearby laptops.
3. **Expected:** the laptop appears with its name.
4. **If it does not appear:** the router may block multicast, or the Wi-Fi may isolate clients. Use the QR pairing in test 2 anyway; it does not need discovery. Record which it was.

## Test 2: Pairing by QR, with fingerprint check

1. On the laptop, click "Pair a phone". A QR code appears and a 2-minute timer starts.
2. On the phone, scan the QR code.
3. **Expected:** the phone shows the laptop's name and fingerprint, then "Paired".
4. Check the laptop's device list: the phone appears, not revoked.
5. **Negative check:** after the QR expires (wait 2 minutes), scan the same QR. **Expected:** "pairing unavailable".
6. **Negative check:** generate a new QR, scan it once successfully, then scan it again. **Expected:** the second scan is refused.

## Test 3: Phone to laptop, small file

1. On the phone, choose a 2 MB file to send to the paired laptop.
2. **Expected:** progress increases; the transfer shows as complete on both devices.
3. Compare the SHA-256 of the file on the phone and the file saved in the laptop's NEXORA folder (in Downloads). They must match.

## Test 4: Laptop to phone, small file

1. On the laptop, offer a 2 MB file to the paired phone.
2. On the phone, accept the offer and download.
3. **Expected:** the downloaded file's SHA-256 matches the original.

## Test 5: Interrupted transfer and resume

1. Start a 100 MB transfer from the phone to the laptop.
2. At about 30 %, turn off Wi-Fi on the phone for 20 seconds, then turn it back on.
3. **Expected:** the transfer pauses with an error, then resumes from the last stored position without starting over. It must not report complete until the SHA-256 matches.
4. Repeat with the laptop asleep for 1 minute during the transfer. **Expected:** after the laptop wakes, the transfer resumes.
5. Repeat with the NEXORA desktop app closed and reopened mid-transfer. **Expected:** the transfer resumes after the app restarts.

## Test 6: Large files, both directions

1. Phone to laptop: 1 GB file. Record the average speed and the SHA-256 of both copies.
2. Laptop to phone: 1 GB file. Record the same.
3. **Expected:** both hashes match. If a transfer fails, record the error text and the point of failure.

## Test 7: Revocation

1. On the laptop, revoke the phone.
2. On the phone, try to send a file.
3. **Expected:** the transfer is refused, and the phone reports that it is no longer paired.

## Test 8: Offline operation (the critical requirement)

1. Turn off mobile data on the phone. Keep Wi-Fi on and connected to the **local** network.
2. Disconnect the laptop from the internet (unplug the router's WAN cable, or block its internet access) while leaving the local network working.
3. Repeat Test 3 and Test 4 with a 2 MB file.
4. **Expected:** both succeed without internet access. If either fails, the failure is a blocker for the offline requirement.

## Test 9: Permissions and Android behaviour

1. On first use, the app should ask for notification permission and explain why. Denying it must not break transfers.
2. Start a large transfer, then press Home. **Expected:** the transfer continues with a foreground-service notification visible.
3. Force-stop the app mid-transfer, reopen it, and resume.
4. Deny the file picker or storage access: **expected:** a clear error, not a crash.

## Test 10: Security checks on the wire

1. Using a laptop-side packet capture on the same network (for example Wireshark, filter `tcp.port == 47823`), confirm the payload is TLS and not readable.
2. Confirm the pairing secret and device token do not appear in the NEXORA desktop log or Android logcat (`adb logcat | findstr /i "token secret"`). **Expected:** no matches.

## Recording results

| Test | Date | Phone model / Android | Laptop / Windows | Result (pass/fail/not run) | Notes (error text, timings, hashes match?) |
|---|---|---|---|---|---|
| 1 Discovery | | | | not run | |
| 2 Pairing by QR | | | | not run | |
| 3 Phone to laptop, 2 MB | | | | not run | |
| 4 Laptop to phone, 2 MB | | | | not run | |
| 5 Interrupted and resumed | | | | not run | |
| 6 1 GB both ways | | | | not run | |
| 7 Revocation | | | | not run | |
| 8 Offline (no internet) | | | | not run | |
| 9 Permissions and background | | | | not run | |
| 10 Wire and log security | | | | not run | |

Do not mark a test as passed unless its expected result was observed on the real devices.
