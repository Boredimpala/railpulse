<div align="center">

<h1>RailPulse</h1>

<p><strong>Minimal, open-source Indian Railways live train tracker — zero ads, zero tracking, 100% standalone.</strong></p>

<p>
  <a href="https://github.com/Boredimpala/railpulse/releases/latest">
    <img src="https://img.shields.io/github/v/release/Boredimpala/railpulse?include_prereleases&style=for-the-badge&color=FF5B22&label=Download%20APK" alt="Download Latest APK" />
  </a>
  <a href="https://github.com/Boredimpala/railpulse/releases">
    <img src="https://img.shields.io/github/downloads/Boredimpala/railpulse/total?style=for-the-badge&color=111113&label=Downloads" alt="Downloads" />
  </a>
  <a href="https://github.com/Boredimpala/railpulse/blob/main/LICENSE">
    <img src="https://img.shields.io/badge/License-GPL--3.0-111113?style=for-the-badge" alt="GPL-3.0 License" />
  </a>
  <img src="https://img.shields.io/badge/Platform-Android-111113?style=for-the-badge" alt="Android" />
</p>

</div>

---

## Screenshots

<p align="center">
  <img src="docs/screenshots/track-light.jpg" width="23%" alt="Live Train Tracking (Light Mode)" />
  <img src="docs/screenshots/timeline-light.jpg" width="23%" alt="Route Timeline" />
  <img src="docs/screenshots/history-light.jpg" width="23%" alt="5-Day Station Arrival History" />
  <img src="docs/screenshots/seats-light.jpg" width="23%" alt="Seat Next to Me Coach Occupancy" />
</p>

<p align="center">
  <img src="docs/screenshots/trains-light.jpg" width="23%" alt="Trains Between Stations (Light Mode)" />
  <img src="docs/screenshots/track-dark.jpg" width="23%" alt="Live Train Tracking (Dark Mode)" />
  <img src="docs/screenshots/trains-dark.jpg" width="23%" alt="Trains Between Stations (Dark Mode)" />
</p>

## Why RailPulse?

Most Indian Railways apps bury live status under banner ads, popups, loan offers, and cluttered screens. RailPulse strips everything down to fast, readable live train data running directly on your device—with light and dark themes designed for day travel and overnight journeys.

## Features

| Feature | What it does |
| :--- | :--- |
| **Live Train Tracking** | Real-time NTES running status, next stop ETA, platform number, halt duration, distance remaining, and live delay badges. |
| **5-Day Station Arrival History** | Tap any station on the route timeline to see its last 5 actual arrivals, average delay, on-time rate, and realistic usual arrival time. |
| **Seat Next to Me** | Enter your coach and berth to inspect an interactive bay layout synced with IRCTC Online Reservation Charts—see when adjacent seats are occupied or empty along your stretch. |
| **Trains Between Stations** | Independent station-to-station search showing live timings, journey duration, class-wise pre-chart availability (`AVL` / `RAC` / `WL`) and post-chart vacant berths (`CC`, `3A`, `2A`, `SL`, etc.). |
| **Delay-Adjusted Wake-Up Alarm** | Set a wake-up alert before any upcoming station; if your train gets delayed further, RailPulse automatically shifts your alarm to match the updated ETA. |
| **Standalone & Private** | Connects directly from your device with zero third-party ad SDKs, zero analytics, and no account login required. |

## Download & Install

1. Go to the **[Latest Release](https://github.com/Boredimpala/railpulse/releases/latest)** and download the `.apk` file under **Assets**.
2. Open the downloaded `.apk` on your Android phone and allow **Install unknown apps** if prompted.

### Auto-Updates with Obtainium

If you use **[Obtainium](https://github.com/ImranR98/Obtainium)**, add this repository URL to receive automatic updates whenever a new version ships:

```text
https://github.com/Boredimpala/railpulse
```

## Build from Source

Requires **Node.js 20+**, **Java 17+**, and the **Android SDK**.

```bash
git clone https://github.com/Boredimpala/railpulse.git
cd railpulse/frontend
npm ci
npm run build
npx cap sync android
cd android && ./gradlew assembleRelease
```

The unsigned release APK will be generated at `frontend/android/app/build/outputs/apk/release/`.

## Tech Stack

- **UI**: Next.js, React, TypeScript, Tailwind CSS
- **Android Runtime**: Capacitor (`CapacitorHttp`, `@capacitor/local-notifications`)
- **Live Data Sources**: Indian Railways NTES, IRCTC Online Reservation Charts, and public train availability endpoints

## Feedback & Issues

Found a bug or have a feature suggestion? Open an issue on **[GitHub Issues](https://github.com/Boredimpala/railpulse/issues)** or use the in-app **Send Feedback** button (`boredimpala@gmail.com`).

## Disclaimer & License

RailPulse is an independent, community-built open-source project and is **not affiliated with, endorsed by, or connected to Indian Railways, IRCTC, or CRIS**. Live train timings and seat availability are fetched directly from public railway enquiry endpoints and may change without notice—always verify critical travel details before boarding.

Licensed under the **[GNU General Public License v3.0 (GPL-3.0)](LICENSE)**.
