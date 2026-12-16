# Architect@Work Experience

**Three interactive installations for ARCHITECT@WORK, built on one particle wall of 400 000 building-material
particles, in one desktop app for macOS and Windows.**

[![Test](https://github.com/IanBakeland/ArchitectAtWork-Experience/actions/workflows/test.yml/badge.svg)](https://github.com/IanBakeland/ArchitectAtWork-Experience/actions/workflows/test.yml)
[![Release](https://img.shields.io/github/v/release/IanBakeland/ArchitectAtWork-Experience?label=release)](https://github.com/IanBakeland/ArchitectAtWork-Experience/releases)
![Platforms](https://img.shields.io/badge/platform-macOS%20%7C%20Windows-lightgrey)

![JavaScript](https://img.shields.io/badge/JavaScript-ES%20modules-F7DF1E?logo=javascript&logoColor=black)
![WGSL](https://img.shields.io/badge/WGSL-WebGPU%20shaders-005A9C)
![Three.js](https://img.shields.io/badge/Three.js-r187%20WebGPU-000000?logo=threedotjs)
![Node.js](https://img.shields.io/badge/Node.js-20.19%2B-339933?logo=nodedotjs&logoColor=white)
![Vite](https://img.shields.io/badge/Vite-8-646CFF?logo=vite&logoColor=white)
![Electron](https://img.shields.io/badge/Electron-45-47848F?logo=electron&logoColor=white)
![C#](https://img.shields.io/badge/C%23-Kinect%20bridge-512BD4?logo=dotnet&logoColor=white)
![Arduino](https://img.shields.io/badge/Arduino-ESP32-00878F?logo=arduino&logoColor=white)
![Cloudflare Workers](https://img.shields.io/badge/Cloudflare-Workers-F38020?logo=cloudflare&logoColor=white)

![The live wall](docs/live.jpg)

| Experience | Page | Input | What visitors see |
|---|---|---|---|
| **TouchWall** | `index.html` | RPLIDAR C1 on a 7 × 3 m wall, ESP32 distance sensor, phones | Touch the wall: the material under your hand gathers into a product with its name |
| **LED Portal** | `portal.html` | Webcam + MediaPipe, phones | Particles fly along with the people walking through the portal's two LED walls |
| **Hallway** | `hallway.html` | Kinect v2 (Windows) or webcam (macOS) | Walking leaves a wake, standing still forms a material, with sound |

**Online demo:** [ianbakeland.com/ArchitectAtWork-Experience](https://ianbakeland.com/ArchitectAtWork-Experience/)
(mouse instead of LiDAR, needs a WebGPU browser).

---

## No code needed: the app

Running an installation means **installing one app and clicking**. No terminal, Node.js, browser or code.

1. Download the installer from [**Releases**](https://github.com/IanBakeland/ArchitectAtWork-Experience/releases):
   `…-mac-arm64.dmg` (Apple Silicon) or `…-Setup-…-win-x64.exe`.
2. Open **Architect@Work Experience** and pick an experience (click, or **1** / **2** / **3**).
   It starts full screen; **⌘⇧L** / **Ctrl+Shift+L** brings the launcher back.
3. **Set up** on a card picks screens, cameras and sound outputs (the portal's two LED screens, one hallway
   per TV). The wall finds its LiDAR by itself and asks for a one-time four-corner calibration.

What the app takes care of:

- **It runs unattended.** Three watchdog layers restart a frozen page, a lost GPU or a crash without a blank
  screen; the launcher restarts a crashed experience. With `{"start": "wall"}` in its `settings.json` it
  starts by itself after a reboot, and a saved calibration goes straight to live.
- **Everything is a setting, not code.** Ports, cameras, room codes, full screen: `settings.json` in the
  app's user folder ([guide §5a](docs/GUIDE.md#5a-desktop-apps-electron-with-watchdogs)).
- **The printed QR codes work out of the box**: the release has their room codes built in.

> The apps are not code signed. First start on a Mac: right-click → **Open**. On Windows: **More info** →
> **Run anyway**.

---

## For developers

### Quick start

```bash
npm install
npm run app -- --lidar=fake --kinect=sim   # the launcher with all three, no hardware needed
npm run dev:fake                           # or the wall in the browser: http://localhost:5173
```

`dev:fake` plays a 48 s simulated visitor loop on the wall: it calibrates itself, then shows multi-touch,
someone leaning on the wall and a swipe. Press **D** for the debug view, **H** for the particle panel.

### Commands

| Command | |
|---|---|
| `npm run dev` / `dev:fake` | Dev server on :5173 with the real / simulated LiDAR. Also serves `/portal.html`, `/hallway.html` |
| `npm start` | Build + serve on :4173 (use this at an event: no reloads) |
| `npm test` | All tests (`node:test`, no framework) |
| `npm run app` | The launcher in development; `app:wall`, `app:portal`, `app:hallway` for one experience |
| `npm run dist:launcher` | The installer for this computer in `release/` |
| `node bridge/lidar.js` | Check the LiDAR on its own |

A release is built by GitHub Actions for macOS and Windows when a `v*` tag is pushed.

### How it works

```
RPLIDAR C1 ─USB─► bridge/ (Node, inside Vite or Electron) ─SSE─► src/lidar/  detect → track → calibrate
                                                                      │
                                                   [{ id, x, y }] in 0..1 of the image
                                                                      ▼
Phones ─► Cloudflare Worker ─SSE─► src/wall/zones.js ───────► src/wall/  touch slots → GPU particles (WGSL)
Kinect / webcam ─► src/hallway/tracking.js ─────────────────► src/wall/engine.js (shared by all three pages)
```

- **One list between sensor and particles.** The LiDAR side hands over only `[{ id, x, y }]` in 0..1.
  It never imports Three.js, and the wall never sees millimetres. Either side can be tested or replaced alone.
- **Pure, tested detection.** `detect.js`, `tracker.js` and `pipeline.js` have no DOM or network, so the
  whole pipeline is replayed against the simulated wall in Node.
- **One particle engine.** `src/wall/engine.js` builds and renders the wall (a line-by-line WGSL port of the
  designer's TouchDesigner file `Particle_Web_Final.toe`); the TouchWall, the portal and the hallway each
  feed it their own input.
- **The launcher wraps, it does not reach in.** `electron/launcher.js` starts each experience as a child
  process running the unchanged `electron/main.js`, which serves the built pages and the LiDAR bridge on
  `127.0.0.1`.

### Project structure

```
src/
  wall/        the particle wall: engine, touch slots, materials, words, shaders/ (WGSL)
  lidar/       LiDAR input: detection, tracking, calibration (pure) + browser connection
  ops/         operator screens: setup, calibrate, verify, debug (hidden from visitors)
  portal/      the LED portal page        hallway/   the hallway page (Kinect, webcam, sound)
  shared/      config, photo library, watchdog, page helpers
bridge/        Node: RPLIDAR C1 driver, ESP32 distance sensor, SSE server, the fake wall
electron/      the desktop apps and the launcher
server/        Vite plugins: LiDAR bridge, local phone server
worker/        Cloudflare Worker for phones online
kinect-bridge/ C# bridge for the Kinect v2 (Windows)
esp32/         Arduino sketch for the distance sensor
test/          node:test tests
```

### Before you change something

Read [AGENTS.md](AGENTS.md): the architecture rules (the shaders follow the TouchDesigner file, no touch may
stay pressed, the bridge never crashes the server, ask before adding a dependency). "Done" means `npm test`
and `npm run build` pass and the page runs with 0 console errors under `npm run dev:fake`.

---

## Documentation

| | |
|---|---|
| [docs/GUIDE.md](docs/GUIDE.md) | The full guide: hardware, Windows/macOS setup, calibration, settings, QR codes, tests, troubleshooting |
| [AGENTS.md](AGENTS.md) | Architecture, folder responsibilities and rules for developers and AI agents |
| [DESIGN.md](DESIGN.md) | Visual identity, interaction design, differences from the TouchDesigner file |
| [docs/hallway.md](docs/hallway.md) | The hallway screen, its Kinect bridge and several hallways on one PC |
| [docs/TECHNICAL_DECISIONS.md](docs/TECHNICAL_DECISIONS.md) | The technical choices, their alternatives and evidence |

## Credits

Particle wall: a port of the designer's TouchDesigner project `Particle_Web_Final.toe`. Built from
[ThreeToTouchDesigner](https://github.com/IanBakeland/ThreeToTouchDesigner) (WebGPU wall, phones) and
[TouchLidarTest](https://github.com/IanBakeland/TouchLidarTest) (LiDAR driver, calibration).
Photos: Architect@Work exhibitors. LiDAR: Slamtec RPLIDAR C1.
