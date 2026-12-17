# Vendor API comparison: Samsung, Fitbit (Google Health), Garmin

Status: **research only, no accounts created, no applications registered, no terms accepted, no integration built.**
Research date: 2026-12-17. Sources are official vendor pages, read through a web-fetch step. Where a page did not state something, this document says so. Nothing here is a commitment from any vendor.

Labels used:
- **Confirmed**: stated on an official page that was read.
- **Not stated**: the page read did not say. This is not the same as "not available".
- **Unverified**: only a forum, blog or search snippet said it, or pages conflict. Do not plan around it until checked with the vendor.

---

## 1. Summary

| | Samsung | Fitbit / Google Health | Garmin |
|---|---|---|---|
| Realistic first step for NEXORA | Phone-side Health Data SDK (no watch code needed) | Google Health API (the legacy Fitbit Web API is already off) | Not recommended until application status is confirmed |
| Real-time watch sensor access | Yes, but only on Galaxy Watch4+ with the watch-side Sensor SDK | No (synced data only) | Yes, with the Health SDK (enterprise, BLE, paid terms) |
| Account or approval needed to *test* | Developer mode, per docs, without registration | Google Cloud project and OAuth client | Request form, then evaluation licence |
| Approval needed to *distribute* | Partner request, package name and SHA-256 | OAuth verification and third-party security review above 100 users | Enterprise partner agreement and licence fee or device order |
| Cost stated | Not stated | Not stated | Evaluation free; commercial use needs licence fee or minimum device order (no amount) |
| Current risk | Partner approval criteria unknown | Legacy API turned off on 2026-11-02; restricted scopes | Application status conflicting; likely business-only |

**Recommendation (for your decision, not yet acted on):** start with the **Samsung Health Data SDK** on a phone for steps, sleep and heart-rate history, tested with a physical Galaxy Watch. It needs no vendor account for testing in developer mode (per Samsung's docs). Treat Fitbit and Garmin as later items that need a registration decision from you first.

---

## 2. Samsung

### 2.1 Official APIs and SDKs

| SDK | What it is | Page read |
|---|---|---|
| Health Data SDK | Phone-side Android SDK that reads the Samsung Health app's data store | [overview](https://developer.samsung.com/health/data/overview.html), [FAQ](https://developer.samsung.com/health/data/faq.html), [process](https://developer.samsung.com/health/data/process.html) |
| Health Sensor SDK | Watch-side SDK that reads sensors directly on the watch | [overview](https://developer.samsung.com/health/sensor/overview.html), [FAQ](https://developer.samsung.com/health/sensor/faq.html) |
| Privileged Health SDK | Separate offering with its own access terms | **Not verified.** The page at `/health/privileged/faq.html` returned the Sensor SDK FAQ, so no privileged-SDK terms were found |

### 2.2 Devices and operating systems

- **Health Data SDK (confirmed):** Android 10 (API 29) or later, on Samsung and non-Samsung phones. Requires Samsung Health 6.30.2 or later and Java 17 or later. Does not run on emulators. Requires Samsung Health to be installed.
- **Sensor SDK (confirmed):** Galaxy Watch4 series and later, running Wear OS powered by Samsung. Does not run on emulators. Tracker availability "can differ depending on the specific Galaxy Watch model and the watch software version", so the capability-check API must be used at runtime.
- **Galaxy Watch and the Data SDK (confirmed):** The watch does not talk to the SDK directly. Data from a watch or ring "automatically transfers its data to a paired mobile phone's Samsung Health app", and the SDK reads from that app.

### 2.3 Features

| Feature | Data SDK | Sensor SDK |
|---|---|---|
| Battery level | **Not stated** | **Not stated** |
| Steps | Data store access (specific data types not enumerated in the pages read) | Not listed in the pages read |
| Heart rate | Data store access | Yes, continuous, including inter-beat intervals (confirmed) |
| Sleep | **Not verified** | Not listed |
| Notifications | Not in scope | Not in scope |
| Device controls | Not stated | Not stated |
| Write data | Yes, only with an access code from partnership (confirmed) | Not stated |

### 2.4 Real-time or synced

- **Data SDK: historical / on demand (confirmed).** Reads "saved health data". Changes are checked on demand with `readChanges`. Continuous streaming is not described.
- **Sensor SDK: continuous (confirmed).** Trackers deliver data "as a continuous event". Only one on-demand tracker can run at a time; several continuous trackers can run together. The accelerometer records at 25 Hz continuously.

### 2.5 Accounts, approval, permissions, restrictions

- **Testing:** developer mode in Samsung Health (Data SDK) and "developer mode of Health Sensor Service" (Sensor SDK, testing or debugging only). The docs say developer mode is for testing without registration, but whether it needs a Samsung account was **not stated**.
- **Distributing an app (confirmed):** "must register your app by submitting a partner request" with package name and SHA-256 signature. Samsung calls partnership "an exclusive service". Approval criteria are **not stated**.
- **Writing health data (confirmed):** requires an access code from partnership, valid for one application.
- **Reading data (confirmed):** requires the user's agreement to SDK data permissions. Samsung asks developers not to repeat permission requests needlessly.
- **Health-data restriction (confirmed, Data SDK):** data "is intended for fitness and wellness purposes only and is not for the diagnosis or treatment of any medical condition."
- **Sensor SDK permission (confirmed in release notes, v1.4.1):** a special permission `READ_ADDITIONAL_HEALTH_DATA` is listed.

### 2.6 Pricing and limits

- **Cost:** **Not stated** on any page read.
- **Usage limits:** no numeric limits stated.

### 2.7 Complexity and approach for NEXORA

- **Complexity:** medium. Android, Kotlin, and a physical Galaxy Watch4+ for the Sensor SDK. The Data SDK needs no watch code.
- **Recommended path:** Data SDK on the phone, reading steps, sleep and heart-rate history, after user consent. Test in developer mode on a physical phone with a Galaxy Watch. Defer the Sensor SDK, because it needs a watch app and the partner process.
- **Open questions for you:** Samsung's partnership criteria, and whether developer mode requires an account.

---

## 2A. Samsung Health Data SDK: feasibility study (2026-12-17)

Scope: phone-side Health Data SDK only. The watch-side Sensor SDK is out of scope for now. Research only; no SDK file downloaded, no account created, no partner request submitted.

Labels: **Verified** = stated on an official page read. **Unverified** = not stated, or only inferred. **Not tested** = needs hardware NEXORA does not have.

### Q1. Developer mode without partner registration or a paid account

- **Verified:** "During development, you can use the SDK without registration by enabling the developer mode." ([FAQ](https://developer.samsung.com/health/data/faq.html))
- **Verified:** developer mode "is ONLY intended for testing or debugging" and must not be given to app users. ([developer mode](https://developer.samsung.com/health/data/guide/developer-mode.html))
- **Verified:** developer mode "temporarily bypass[es] the signature check". ([app verification](https://developer.samsung.com/health/data/guide/app-verification.html))
- **Verified:** registration is needed only to distribute to users, and to **write** data (an access code). Without registration the SDK blocks calls and throws `AuthorizationException` outside developer mode.
- **Unverified:** whether developer mode needs a Samsung account. Not stated. A Samsung account is needed only for Dev Support, per the [developer-support page](https://developer.samsung.com/health/data/developer-support.html).
- **Verified:** no paid licence or fee is stated for developer mode. No fee is stated for any mode.

### Q2. Prerequisites

| Item | Status | Source |
|---|---|---|
| Android 10 (API 29) or later | Verified | [introduction](https://developer.samsung.com/health/data/guide/introduction.html) |
| Samsung Health 6.30.2 or later | Verified | introduction, release note |
| Java 17 or later | Verified | introduction |
| Emulator | **Not supported** (verified) | introduction |
| Non-Samsung Android phones | Stated as supported (release note 1.1.0) | [release note](https://developer.samsung.com/health/data/release-note.html) |
| Enable developer mode | Verified: tap the Samsung Health version line 10+ times, choose Developer mode, then turn on Developer Mode for Data Read | [developer mode](https://developer.samsung.com/health/data/guide/developer-mode.html) |
| Permissions | Verified flow: `HealthDataStore.getGrantedPermissions`, then `requestPermissions(Set<Permission>, Activity)`. Constants include `DataTypes.STEPS`, `DataTypes.HEART_RATE`, `DataTypes.SLEEP` with `AccessType.READ` | [permission request](https://developer.samsung.com/health/data/guide/hello-sdk/permission-request.html) |
| Exact Android manifest permission names | **Not stated** | |
| Minimum Samsung Health app version for permissions | "Sufficiently recent" only (`ERR_OLD_VERSION_PLATFORM`). No minimum beyond 6.30.2 is stated | permission page |
| Galaxy Watch models | **Not stated.** Watch, Galaxy Fit, Galaxy Ring and scales are named as sources | [device manager](https://developer.samsung.com/health/data/guide/features/device-manager.html) |

### Q3. Historical metrics actually accessible

| Metric | Read | Aggregate | Read changes | Timestamps and offset |
|---|---|---|---|---|
| Steps | **Not listed** as a plain read. Only Aggregate is listed | Verified | Not stated | Not stated |
| Sleep | Verified | Verified (per property) | Verified | Not stated |
| Heart rate | Verified | Verified (per property) | Verified | Not stated |
| Irregular rhythm, sleep apnea (SDK 1.1.0) | Verified | n/a | Verified | Not stated |

- **Verified:** a read returns "a list of data points" with a data ID and data source (app and device). Queries filter by data type, time range, or data source ([data access](https://developer.samsung.com/health/data/guide/features/data-access.html)).
- **Unverified:** the start and end timestamp fields, and time zone or UTC offset. The docs don't name them. This matters for correct daily totals. Confirm on hardware.
- **Impact on steps:** NEXORA cannot assume per-sample step history. Only aggregate queries are documented. The design has to be built around aggregates.

### Q4. Local access on the phone after the watch syncs

- **Verified:** a Galaxy Watch "automatically transfers its data to a paired mobile phone's Samsung Health app". The SDK reads from that phone-side store.
- **Unverified:** whether the SDK works offline, and how often the watch syncs. Not stated.
- **Not tested:** whether data appears after a real sync. Needs a physical phone and watch.

### Q5. Privacy, consent and health-data handling

- **Verified:** "User data can be accessed only after obtaining clear user consent." Each permission is a data type plus an access type. The app must not repeat permission requests needlessly.
- **Verified:** data "is intended for fitness and wellness purposes only and is not for the diagnosis or treatment of any medical condition." NEXORA must show that restriction.
- **Verified:** the Dev Support route needs a Samsung Account and a log report. That report could contain data, so it must be reviewed before sending.
- **Not stated:** whether the SDK sends data off the phone. It is the SDK's own data handling, not NEXORA's.
- **NEXORA rules (proposed, for your approval):**
  1. Read health data on the phone only. Keep it on the phone by default.
  2. Ask for each metric separately, and show what is read and why.
  3. Send health data to the backend only after a separate explicit opt-in. Never by default.
  4. Give a one-tap revoke, and delete local copies on revoke.
  5. No health data in logs, crash reports or analytics.

### Q6. Testing strategy without vendor accounts or partner applications

1. Use developer mode on a physical Android phone with Samsung Health 6.30.2+ and a paired Galaxy Watch4+. No account needed, per the FAQ.
2. The emulator cannot run the SDK, so it cannot test this. Emulator testing covers only compile and UI.
3. Use only the user's own data, with explicit consent in the app.
4. Do not distribute the build. Distribution requires a partner registration, which is on hold.

### Feasibility verdict

- **Feasible in principle, per official docs:** yes, for historical steps (aggregates), sleep and heart rate, on a phone in developer mode, without registration.
- **Not verified:** all of it. Nothing has been run. NEXORA has no phone with Samsung Health and no Galaxy Watch, and no SDK file.
- **Blockers to a proof of concept:**
  1. **Download approval.** `samsung-health-data-api.aar` v1.1.0, 1.78 MB, from Samsung's developer file link listed on the [process page](https://developer.samsung.com/health/data/process.html). Needs your explicit OK. Whether the download needs a Samsung account is not stated; if it does, that is an account creation and needs its own approval.
  2. **Hardware.** A physical Android phone with Samsung Health 6.30.2+, and a Galaxy Watch4+ that is paired. Please confirm whether you have these.
  3. **Licence terms for the SDK.** Not stated on the pages read. Needs checking before the file is added to the repository.

### Proof of concept: not started

No PoC code has been written. It would add a binary dependency that CI cannot build without the SDK, and it cannot be verified without hardware. Once approvals 1 and 2 are given, the PoC would be a feature-flagged `SamsungHealthAdapter` behind the Phase 1 `DeviceAdapter` contract, with no simulated data.

---

## 2A-1. Samsung adapter: design (not implemented)

Status: **design only.** No code, no SDK file, no dependency added. Nothing here is verified on hardware.

### Dependency and licence (open)
- Artifact: `samsung-health-data-api.aar`, v1.1.0, 1.78 MB, from Samsung's developer site (link on the [process page](https://developer.samsung.com/health/data/process.html)).
- **Not yet obtained.** The download route requires a Samsung sign-in. The owner will download the file manually. No account has been created or used by NEXORA.
- **Licence:** the terms for this SDK were not stated on the pages read. Only general "Samsung Developer Terms" and an "Open Source License" link were seen. Before the file is committed to the repository, the licence must be read and must permit redistribution. If it does not, the file stays outside the repository and the build fetches it from the owner's machine only.
- **Checksum and source:** to be recorded (SHA-256 and the download URL) once the file is provided.
- **Consequence for CI:** the adapter cannot compile without the AAR. The adapter is therefore kept out of the default build, behind a Gradle property and a runtime feature flag. CI must still pass without the file.

### Hardware prerequisites (none present now)
| Item | Required | Present |
|---|---|---|
| Android phone | Android 10 (API 29) or later, not an emulator | **No** |
| Samsung Health app on the phone | version 6.30.2 or later | **No** |
| Developer mode in Samsung Health | enabled per Samsung's steps | **No** |
| Galaxy Watch | Galaxy Watch4 or later, paired to the phone | **No** |
| Java | 17 or later (build) | Not checked |

### Adapter shape (proposed, not built)
- Implements the existing Phase 1 `DeviceAdapter` contract. Category: `SMARTWATCH` (through the phone-side store).
- Read-only. Writes are out of scope, since they need an access code from partnership.
- Metrics: sleep and heart-rate history through Read. Steps only through Aggregate, in a separate step.
- Consent: a separate permission and a separate in-app switch for each category (sleep, heart rate, steps). A category is requested only when the user turns it on.
- Storage: local only for this phase. Nothing leaves the phone. No backend upload.
- Errors surfaced as `UnavailableReason`: missing permission, Samsung Health missing or too old, developer mode off, SDK error. No placeholder values.
- Timestamps: not documented by Samsung. The adapter must not assume a time zone or offset until verified on hardware.
- Battery: not requested in this phase (not documented as readable).

### Verification plan once the prerequisites are met
1. Record device model, Android version, Samsung Health version, watch model, and developer-mode status.
2. Grant each permission and check the result. Check denial and revocation.
3. Read sleep and heart-rate history for a known period, and compare against the Samsung Health app's own display.
4. Check step aggregates against the same app.
5. Record timestamp and offset fields, and check behaviour across a time zone change.
6. Only then move a result from "unverified" to "physically tested".

## 2B. Samsung-specific open questions for Samsung

Ask only after you approve. These are the questions not answered by the docs:

1. Can a developer-mode build read steps as individual samples, or only as aggregates?
2. What are the start and end timestamp fields, and how are time zone and UTC offset handled?
3. Is a Samsung account needed to download the SDK, or to enable developer mode?
4. What is the licence for the SDK, and does it limit commercial use?
5. Which Galaxy Watch models are supported for the Health Data SDK?
6. What are the partner approval criteria, fee and timeline, for a future distribution decision?

---

## 2C. Fitbit (on hold): what a future decision would need

Not to be implemented. Documented for a later decision.

- **Privacy policy and terms:** the Google Health API requires URLs for both. NEXORA has no hosted privacy policy or terms today. Hosting them is a decision, and it needs a domain or a hosting account.
- **Hosting and data flow:** Fitbit data is synced data, so it would reach NEXORA through the Google Health API and the backend. The design must choose between server-side and on-device handling, and must avoid sending health data to the backend unnecessarily.
- **Verification:** restricted scopes need a security review. Above 100 users, OAuth verification and a third-party security review are required. Both take time and may cost money, which is not stated.
- **Re-consent:** legacy tokens cannot be carried over. Every user must re-consent.

## 2D. Garmin (on hold): questions to ask Garmin

Not to be applied for. Ask these only when a decision is made:

1. Is the Garmin Connect Developer Program accepting new applications now? If paused, when is it expected to reopen?
2. Can an individual developer get API access for personal use, and under what terms?
3. What is the licence fee or minimum device order for commercial use?
4. Is the Health SDK (Standard and Companion) available to a company without enterprise status?
5. Which watch models support the Companion SDK's real-time streams?

## 3. Fitbit (Google Health API)

### 3.1 Official APIs

- **Google Health API (confirmed):** the successor to the Fitbit Web API. See [developers.google.com/health](https://developers.google.com/health).
- **Legacy Fitbit Web API (confirmed, turned off):** [developers.google.com/health/about.md.txt](https://developers.google.com/health/about.md.txt) states:
  - 30 September 2026: support ended.
  - **2 November 2026: "The Fitbit Web API and Fitbit OAuth endpoints were turned off and no longer function or sync data."** Requests fail with HTTP 410 Gone.
- **The migration page** ([migration](https://developers.google.com/health/migration)) still says "while the Fitbit Web APIs are still active" and gives no dates. That conflicts with the about page. The about page is the more specific source, and today is after its shutdown date. Treat the legacy API as **unavailable**.
- **Note:** the older `dev.fitbit.com` pages redirect to the Google Health site, so they cannot be used.

### 3.2 Devices and operating systems

- **Confirmed:** all Fitbit devices and Google Pixel watches, current and previous, return data through the Google Health API.
- **Confirmed:** a user can use the Google Health app with a phone and no wearable ("MobileTrack").
- **Confirmed:** requires the Google Health mobile app and a personal Google Account. Google Workspace accounts are not supported.

### 3.3 Features

- **Heart rate (confirmed):** `heart-rate` data type, sample resolution 1 second, scope `…health_metrics_and_measurements.readonly`.
- **Steps (confirmed in summary of a truncated table):** `steps`, interval type, 1-minute resolution.
- **Sleep (confirmed in summary):** `sleep`, scope `…sleep.readonly`.
- **Battery:** **Not found.** The data-type table was truncated, and the battery entry was not seen. Unverified.
- **Notifications, device controls:** Not stated.
- **Intraday data and webhooks (confirmed):** "intraday data and webhooks are now available for all relevant data types."

### 3.4 Real-time or synced

- **Synced, not real-time (confirmed):** "Updates to the user's data is only available after they sync their activity tracker." Background sync is about every 15 minutes; MobileTrack about hourly while the app is open. The developer checklist recommends webhooks over polling.

### 3.5 Accounts, approval, permissions, restrictions

- **Registration (confirmed):** a privacy policy URL, a terms of service URL, an audience (internal or external), and a support email. The app must use User type External; Internal is not allowed.
- **Restricted scopes (confirmed):** "All Google Health API scopes are categorized as Restricted, necessitating a privacy and security review for access."
- **Unverified apps (confirmed):** a new app is "in an unverified state with a cap of 100 users".
- **Above 100 users (confirmed):** requires a third-party security review and OAuth verification, which "can take several days".
- **Testing mode (confirmed):** refresh tokens expire after 7 days. Published mode is recommended.
- **Migration (confirmed):** legacy tokens cannot be transferred. Users must re-consent.
- **Client rules (confirmed):** Google OAuth2 client libraries and system browsers, not embedded WebViews.

### 3.6 Pricing and limits

- **Rate limits (confirmed):** 300 requests per user per minute. Per project: 120,000 per minute, and 86.4 million per day. Unverified apps are capped at 250 requests per second total (100 users at 2.5 per second each). Exceeding returns HTTP 429.
- **Quota (confirmed):** more than 10,000 sign-ups or re-authentications per 24 hours needs a quota increase in advance.
- **Cost:** **Not stated.**

### 3.7 Complexity and approach for NEXORA

- **Complexity:** high. OAuth with Google, a privacy policy and terms hosted by NEXORA, a security review before more than 100 users, and re-consent handling.
- **Data model:** synced only. Suits history and daily summaries, not live readings.
- **Privacy:** health data goes through the NEXORA backend unless it is handled on the device. A design decision is needed before any build (see the request to avoid sending health data to the server unnecessarily).
- **Recommended path:** do not build yet. Requires your decision on hosting a privacy policy and on the review.

---

## 4. Garmin

### 4.1 Official APIs and SDKs

| Product | What it is | Page read |
|---|---|---|
| Connect Developer Program (cloud APIs) | Activity, Health, Courses, Training, Women's Health, Golf APIs | [overview](https://developer.garmin.com/gc-developer-program/overview), [enterprise FAQ](https://developer.garmin.com/gc-developer-program/enterprise/program-faq/) |
| Health SDK (mobile) | Standard SDK (on-phone, no Garmin server) and Companion SDK (real-time BLE) | [overview](https://developer.garmin.com/health-sdk/overview/), [Q&A](https://developer.garmin.com/health-sdk/questions-answers/) |
| Connect IQ SDK | Watch app development, free | Mentioned only; not reviewed in depth |

Pages that returned HTTP 404 and could not be read: the program FAQ at `/gc-developer-program/program-faq`, and the Health API page at `/gc-developer-program/health-api` (both permanent 404 for the URLs tried), and the Japanese Health API page.

### 4.2 Devices and operating systems

- **Health SDK (confirmed):** Android and iOS. Garmin wearables connect over Bluetooth Low Energy. The Q&A does not list device models.
- **Connect Developer Program (confirmed):** cloud-side; device model list not stated.

### 4.3 Features

- **Health SDK, all-day metrics (confirmed):** device battery percentage, body battery, calories, distance, floors climbed, heart rate, pulse ox, respiration, sleep and advanced sleep, steps, stress, and more.
- **Health SDK, real-time streams (confirmed, Companion SDK):** accelerometer, device battery percentage, beat-to-beat intervals, heart rate, steps, stress, and a unique device ID.
- **Notifications and device controls:** not stated in the pages read.

### 4.4 Real-time or synced

- **Companion SDK: real-time via BLE (confirmed).**
- **Standard SDK: on-phone, reads from the app, no Garmin servers (confirmed).**
- **Connect Developer Program: cloud-synced.** Starter is push-only with no historical data. Enterprise is push or ping/pull, with one month or more of history (confirmed, from the overview page).

### 4.5 Accounts, approval, permissions, restrictions

- **Application status (conflicting, unverified):**
  - The overview page shows a "REQUEST NOW" button for Starter access and invites requests. The enterprise FAQ says the program "supports a broad range of organizations, from individual developers and startups to companies operating at significant scale."
  - Third-party sources (a blog and forum posts) say new applications have been paused, with no reopening date. Garmin's own pages do not say whether applications are paused or open.
  - **Conclusion: cannot be confirmed. Ask Garmin before planning.**
- **Process (confirmed):** request form, then approval. The enterprise FAQ says a typical integration takes 1 to 4 weeks. That is integration time, not approval time.
- **Health SDK (confirmed):** for "Garmin Health enterprise partners". Access is by "Request now", then an evaluation licence.
- **Personal developers (conflicting):** the Connect Developer Program overview lists a Personal tier (own data only, pull-only). The Health SDK is enterprise-only. Individuals are **not** described as eligible for the SDK.
- **Business restriction:** the Connect Developer Program page says the programme is for business use. The Personal API page was not fetched.

### 4.6 Pricing and limits

- **Connect Developer Program (confirmed):** no licensing or maintenance fees for access, but "some metrics may require a license fee payment or minimum device order quantity for commercial use".
- **Health SDK (confirmed):** evaluation is free. Commercial use requires "a license fee or minimum device order". No amount is stated.
- **Amounts:** not stated anywhere read.

### 4.7 Complexity and approach for NEXORA

- **Complexity:** high for the SDK (enterprise partnership, BLE, Android and iOS SDKs). Medium for the Connect API (cloud, server-side, business terms).
- **Recommended path:** do not apply until the programme status and personal-use terms are confirmed by Garmin. Note that a Companion SDK integration would be the only real-time Garmin route, and it has a paid commercial condition.

---

## 5. Apple (for completeness, not investigated)

- **Apple Watch** pairs only with an iPhone. There is no Android integration. Not investigated further.
- **AirPods** battery and controls are not exposed through a public Android API. Not investigated further.

---

## 6. Sources

Samsung:
- https://developer.samsung.com/health/data/overview.html
- https://developer.samsung.com/health/data/faq.html
- https://developer.samsung.com/health/data/process.html
- https://developer.samsung.com/health/data/guide/introduction.html
- https://developer.samsung.com/health/sensor/overview.html
- https://developer.samsung.com/health/sensor/faq.html
- https://developer.samsung.com/health/privileged/faq.html (returned the Sensor SDK FAQ)
- https://developer.samsung.com/health/sensor/release-note.html (via search, not fetched directly)

Google Health / Fitbit:
- https://developers.google.com/health (landing page)
- https://developers.google.com/health/about.md.txt (turn-off dates)
- https://developers.google.com/health/migration (migration; no dates)
- https://developers.google.com/health/data-types.md.txt (partly truncated)
- https://developers.google.com/health/setup.md.txt
- https://developers.google.com/health/developer-checklist.md.txt
- https://developers.google.com/health/rate-limits.md.txt
- https://dev.fitbit.com/... (redirects to the Google Health site; not usable)

Garmin:
- https://developer.garmin.com/gc-developer-program/overview
- https://developer.garmin.com/gc-developer-program/enterprise/program-faq/
- https://developer.garmin.com/health-sdk/overview/
- https://developer.garmin.com/health-sdk/overview-japanese
- https://developer.garmin.com/health-sdk/questions-answers/
- https://developer.garmin.com/gc-developer-program/health-api (404 at time of read)
- https://developer.garmin.com/gc-developer-program/program-faq (404 at time of read)

## 7. What this investigation does not establish

- Whether Samsung partner approval is granted, and on what criteria.
- Whether Samsung developer mode needs an account.
- Whether any Fitbit battery metric exists in the Google Health API.
- Whether Garmin is accepting new developer applications, and personal-use terms.
- Any price, for any vendor.
- Whether any of these APIs works with a specific model, since no device has been tested.
