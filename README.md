# Taskmaster

A clean, responsive task manager for **Mobile** and **Desktop**, built with zero external dependencies (Node.js + built-in SQLite + installable Progressive Web App).

## Features

1. **Account login & registration** — salted `scrypt` password hashing, `HttpOnly` session cookies, and strict per-user task isolation.
2. **Fast task entry** — prominent top composer on desktop and a thumb-friendly sticky bottom bar on mobile.
3. **Instant task name & tickbox generation** — newly added tasks appear immediately with custom animated tickboxes.
4. **Tick to complete** — toggle tasks complete/incomplete with instant visual feedback, live progress tracking, inline rename, filters (`All`, `Active`, `Completed`), delete, and light/dark themes.

## Getting Started

Requires **Node.js >= 22.5** (tested on Node 24).

```bash
npm start
```

Open **http://localhost:3000** on your desktop browser.

### Opening & Installing on Mobile

- Start the server on your computer with `npm start` (binds to `0.0.0.0` by default).
- Visit `http://<your-computer-lan-ip>:3000` from your phone on the same Wi-Fi network.
- Tap **Add to Home Screen** (iOS Safari) or **Install app** (Android Chrome / Desktop Chrome / Edge) to install Taskmaster like a native app.

## Scripts

- `npm start` — Run the server (`PORT=3000` by default, data stored in `data/taskmaster.db`).
- `npm run dev` — Run with live reload (`node --watch server.js`).
- `npm test` — Run API and security integration tests.
