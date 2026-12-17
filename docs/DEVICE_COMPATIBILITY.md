# Device Compatibility

This page states what NEXORA is built for, what has been tested on real hardware, and what is not claimed. Nothing here is universal compatibility.

## Platform requirements (as configured in the code)

| Platform | Minimum | Source |
|---|---|---|
| Android app | Android 8.0 (API 26); targets API 35 | `mobile-android/app/build.gradle.kts` |
| Windows desktop | Windows 10/11 with WebView2 (required by Tauri 2) | `desktop/src-tauri/tauri.conf.json`; WebView2 is a Tauri 2 requirement, not checked by this repo |
| Website | Current Chrome, Edge, Firefox, Safari | browser features used by Next.js 16 |

## Physical-device status

| Device | Role | Status |
|---|---|---|
| Android phone (any model) | Android app | **not tested** on hardware. Emulator AVD `Pixel_7_API_36` exists locally but has not been booted for testing |
| Windows laptop (any model) | desktop app | **not tested** on hardware; the Tauri bundle has not been built. The LAN server has run only on loopback in tests |
| Smartwatches | wearable studio | **not supported**. The wearables page shows simulated telemetry only |
| Headphones and earbuds | audio controls | **not supported** (no device protocol code) |
| Android devices with notification mirroring | notification relay | **not supported**. The listener service is an in-memory stub |

No model, manufacturer or Android skin is claimed as compatible.

## Feature support by device class

| Feature | Android phone | Windows laptop | Notes |
|---|---|---|---|
| Account sign-in | implemented, not device tested | implemented, not device tested | needs the backend |
| QR pairing | implemented, not device tested | implemented, not device tested | QR pairing uses the server |
| File upload via server | implemented, not device tested | implemented, not device tested | needs internet |
| File download via server | implemented, not device tested | implemented, not device tested | needs internet |
| LAN / offline transfer (Wi-Fi, no internet) | implemented, **local tests only** | implemented, **local tests only** | `docs/LAN_PROTOCOL.md`. Needs a two-device test below |
| Discovery on the local network (NSD / mDNS) | implemented, not tested on a network | implemented, not tested on a network | discovery is a hint only; trust comes from pairing |
| Wi-Fi Direct | **planned, research** | **planned, research** | hardware dependent |
| BLE discovery and control | **planned, research** | **planned, research** | control messages only |
| Notification mirroring | **stub** | not implemented | not functional end to end |
| Incoming-call alerts and call actions | not implemented | not implemented | needs OS permissions and design |
| Wearable telemetry | simulated only | simulated only | labelled as simulated in the website |
| Health metrics from a real device | not implemented | not implemented | no hardware adapter |
| Audio controls | not implemented | not implemented | no device protocol |

## Universal Device Hub: recorded compatibility (Phase 1)

Source of truth in code: `mobile-android/app/src/main/java/com/nexora/mobile/devicehub/CompatibilityData.kt`. Any row not listed is UNSUPPORTED.

| Feature | Platform | Status | Test status | Protocol / SDK |
|---|---|---|---|---|
| LAN file transfer | Android (any manufacturer) | SUPPORTED | Unit tested | NEXORA LAN protocol v1, HTTPS, pinned fingerprint |
| LAN file transfer | Windows | SUPPORTED | Unit tested | NEXORA LAN protocol v1 (Rust) |
| Bluetooth battery, GATT battery service, media controls, Health Connect, Windows Bluetooth | all | UNSUPPORTED | Not tested | Planned in Phases 2–6 |
| Samsung Health historical steps, sleep, heart rate | Android phone with Samsung Health 6.30.2+ | UNSUPPORTED (not implemented) | Not tested | Samsung Health Data SDK, developer mode only. Feasibility study done, see `docs/VENDOR_API_COMPARISON.md` section 2A. No phone, watch or SDK file available |
| Samsung Galaxy Watch continuous sensors | Galaxy Watch4+ | UNSUPPORTED (not implemented) | Not tested | Samsung Health Sensor SDK. Not in scope yet |
| AirPods battery and controls | Android | UNSUPPORTED | Not tested | No public Android API is used. Apple integration is iOS and macOS only |
| Apple Watch | Android | UNSUPPORTED | Not tested | Apple Watch pairs only with an iPhone |

No row has been physically tested. Bluetooth hardware has not been tested by anyone on this project.

## Samsung Health prerequisites (not present; no physical testing done)

| Prerequisite | Needed | Status |
|---|---|---|
| Android phone, Android 10+ | yes | **not available** |
| Samsung Health 6.30.2+ with developer mode | yes | **not available** |
| Galaxy Watch4+ paired to that phone | yes | **not available** |
| SDK file `samsung-health-data-api.aar` v1.1.0 | yes | **not obtained** (owner to download) |
| SDK licence checked for redistribution | yes | **not checked** |

No Samsung Health feature is physically tested. No compatibility is claimed for any Samsung model.

## Physical test matrix to complete

For each combination, record the device model, OS build, app version, date and result in `docs/TESTING.md`.

1. Pair one Android phone with one Windows laptop using the QR flow (requires internet for the current implementation).
2. Transfer a 2 MB file phone → laptop; verify SHA-256 on both ends.
3. Transfer the same file laptop → phone.
4. Interrupt the network during a 100 MB transfer; resume; verify.
5. Repeat with a 1 GB file in both directions.
6. Repeat 1–5 over the LAN with Wi-Fi only, and with internet disabled (see the LAN checks below).
7. Revoke the device on the laptop; confirm the phone is refused.

LAN-specific checks (Wi-Fi only, internet off for the transfer):

8. Pair by QR. Confirm the laptop shows the request and the phone waits until the laptop user confirms. Decline once and confirm the phone stops with a clear message.
9. Confirm the fingerprint shown on the phone matches the laptop before confirming.
10. Send a file phone to laptop. Confirm the laptop shows it as awaiting approval, nothing is stored before approval, and the SHA-256 check passes.
11. Download a file laptop to phone. Confirm the SHA-256 check passes and the file appears under Downloads/NEXORA.
12. Pause and resume a 100 MB transfer. Turn Wi-Fi off mid-transfer, turn it on, and confirm the transfer resumes from the stored offset.
13. Force-stop the app during a transfer. Reopen it and confirm the job shows as interrupted and can resume.
14. Lock the screen during a transfer. Confirm the notification keeps updating, the transfer continues or pauses with a clear state, and nothing is reported as done before verification.
15. Check that the laptop firewall rule is missing and the Local network screen shows it. Add the rule with the shown command, then confirm pairing works.
16. Run two phones at once and confirm each one only sees its own transfers.
17. Restart the laptop app during a transfer. Confirm the transfer resumes after the phone retries.
18. Confirm the laptop is not reachable from a different network (guest or mobile data).

Record the device model, Android and Windows versions, the app build and the result for each step in `docs/TESTING.md`.

Until these are run, do not describe pairing or transfer as device-verified.
