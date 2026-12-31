# Taskmaster

A clean, responsive task manager for **Mobile** and **Desktop**, built with zero external runtime dependencies (Node.js + built-in SQLite + installable Progressive Web App), plus packaged **Android (`.apk`)** and **Windows (`.exe`)** builds.

## Downloads

| Platform | Download | File | Notes |
| --- | --- | --- | --- |
| **Android** | [Download Taskmaster.apk](https://github.com/dheepankarthik/Taskmaster/raw/main/releases/Taskmaster.apk) | `releases/Taskmaster.apk` | Signed APK (Android 7.0+). Self-contained with on-device SQLite storage and PBKDF2 password hashing. |
| **Windows (x64)** | [Download Taskmaster.exe](https://github.com/dheepankarthik/Taskmaster/raw/main/releases/Taskmaster.exe) | `releases/Taskmaster.exe` | Portable Electron desktop build (double-click to run). Runs the embedded Taskmaster server locally with SQLite storage in `%APPDATA%\Taskmaster`. |

> Note: Both binaries are unsigned/self-signed for local distribution, so Windows SmartScreen or Android's "Install unknown apps" prompt may ask for confirmation on first run.

## Features

1. **Account login & registration** — salted password hashing (`scrypt` on Node/Windows, `PBKDF2` on Android) and strict per-user task isolation.
2. **Fast task entry** — prominent top composer on desktop and a thumb-friendly sticky bottom bar on mobile.
3. **Instant task name & tickbox generation** — newly added tasks appear immediately with custom animated tickboxes.
4. **Tick to complete** — toggle tasks complete/incomplete with instant visual feedback, live progress tracking, inline rename, filters (`All`, `Active`, `Completed`), delete, and light/dark themes.

## Getting Started (Web / PWA)

Requires **Node.js >= 22.5** (tested on Node 24).

```bash
npm start
```

Open **http://localhost:3000** on your desktop browser.

### Opening & Installing on Mobile

- Start the server on your computer with `npm start` (binds to `0.0.0.0` by default).
- Visit `http://<your-computer-lan-ip>:3000` from your phone on the same Wi-Fi network.
- Tap **Add to Home Screen** (iOS Safari) or **Install app** (Android Chrome / Desktop Chrome / Edge) to install Taskmaster like a native app.

## Building from Source

- **Android APK:** `bash android/build.sh` (requires Android SDK `build-tools/36.0.0`, `platforms/android-37.0`, and JDK 17+) → outputs `dist/Taskmaster.apk`.
- **Windows EXE:** `npm --prefix electron install && npm --prefix electron run build:win` → outputs `dist/Taskmaster.exe`.

## Scripts

- `npm start` — Run the server (`PORT=3000` by default, data stored in `data/taskmaster.db`).
- `npm run dev` — Run with live reload (`node --watch server.js`).
- `npm test` — Run API and security integration tests.
