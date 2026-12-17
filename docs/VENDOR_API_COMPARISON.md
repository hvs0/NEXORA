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
