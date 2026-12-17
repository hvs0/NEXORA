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
| Windows laptop (any model) | desktop app | **not tested** on hardware; the Tauri bundle has not been built |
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
| LAN / offline transfer | **planned** | **planned** | `docs/LOCAL_OFFLINE_MODE.md` |
| Wi-Fi Direct | **planned, research** | **planned, research** | hardware dependent |
| BLE discovery and control | **planned, research** | **planned, research** | control messages only |
| Notification mirroring | **stub** | not implemented | not functional end to end |
| Incoming-call alerts and call actions | not implemented | not implemented | needs OS permissions and design |
| Wearable telemetry | simulated only | simulated only | labelled as simulated in the website |
| Health metrics from a real device | not implemented | not implemented | no hardware adapter |
| Audio controls | not implemented | not implemented | no device protocol |

## Physical test matrix to complete

For each combination, record the device model, OS build, app version, date and result in `docs/TESTING.md`.

1. Pair one Android phone with one Windows laptop using the QR flow (requires internet for the current implementation).
2. Transfer a 2 MB file phone → laptop; verify SHA-256 on both ends.
3. Transfer the same file laptop → phone.
4. Interrupt the network during a 100 MB transfer; resume; verify.
5. Repeat with a 1 GB file in both directions.
6. Once LAN transfer exists: repeat 1–5 with Wi-Fi only, and with internet disabled.
7. Revoke the device on the laptop; confirm the phone is refused.

Until these are run, do not describe pairing or transfer as device-verified.
