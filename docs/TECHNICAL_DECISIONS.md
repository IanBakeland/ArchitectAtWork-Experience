# Technical decisions

The choices behind the Architect@Work Experience (TouchWall, LED portal, hallway), each with the
problem, what else was considered, why this, its limits, how it was checked and what it gave. Only
evidence that exists in this repository or its history is cited; what was **not** measured or tested is
said so. Longer background: docs/GUIDE.md §12 (stack), §10 (tests and measurements), DESIGN.md, docs/hallway.md.

OLRs (DEVINE): **OLR01-I-1** strategic concept development (reliable, intuitive, low-latency interaction,
a finished prototype) · **OLR02-I-1** methodological project management (justified choices, architecture,
testing, documentation, Git) · **OLR04-I-2** technical engineering & innovation (Kinect, MediaPipe,
real-time rendering, coordinate transformations, hardware abstraction, robustness).

| # | Decision | OLR |
|---|---|---|
| 1 | The LiDAR bridge in Node, inside the Vite server | 02, 04 |
| 2 | Touch processing as pure, tested modules in the page | 02, 04 |
| 3 | Calibration: a homography in the raw lidar frame | 04, 01 |
| 4 | One particle engine for three experiences | 02, 01 |
| 5 | The hallway's sensor behind one message format, chosen per platform | 04, 02 |
| 6 | The Kinect through a separate C# bridge process | 04 |
| 7 | MediaPipe's person detector, in a worker | 04, 01 |
| 8 | The webcam takes over when the Kinect runtime is missing | 01, 04 |
| 9 | A three-layer watchdog for unattended days | 01, 04 |
| 10 | WebGL2 fallback for the hallway only | 01, 04 |
| 11 | Cleanup 2026-12: small verified changes, no restructuring | 02 |
| 12 | The real LED portal: one image over two screens, a wake from a webcam | 01, 04, 02 |
| 13 | The printed QR codes' rooms built into the release | 02 |

---

## 1. The LiDAR bridge in Node, inside the Vite server

- **Challenge:** a web page cannot open a USB serial port; something has to sit between the RPLIDAR C1 and the page.
- **Original:** a Python script from TouchLidarTest, run as a second process on port 8010 behind a proxy.
- **Alternatives:** keep Python (worked, but two runtimes and two processes); Web Serial in the browser
  (no bridge, but Chromium only, the port must be picked by hand, a reload drops the sensor); Node + `serialport`.
- **Chosen:** Node + `serialport`, mounted in the Vite server (`server/lidarBridge.js`), streaming each
  revolution as Server-Sent Events. Advised by our teacher; the rest of the project already runs on Node.
- **Why:** one runtime, one process, one language; no orphan bridge holding the port; the same `node:test` for everything.
- **Limits:** `serialport` is native code; `serialport` is imported only when a real lidar is opened, so
  the fake wall, tests and the online build never load it. The bridge must never throw from an event
  handler (it would take the page server down): every port has an `error` listener.
- **Tested:** `test/bridge.test.js` drives the driver on serialport's mock port (resync after a stray byte,
  unplug mid-scan); docs/GUIDE.md §10: 9.9 Hz through the Vite server with the fake wall, a Vite restart hands the bridge over.
- **Result:** the restart loop, the extra port and the proxy disappeared. A day after the switch the wall
  stopped seeing the bottom of the image; the cause was the lidar tilted ~1° by its cable, found by
  comparing with the previous day's calibration — not Node (docs/GUIDE.md §12).

## 2. Touch processing as pure, tested modules in the page

- **Challenge:** turn ~500 points per revolution into stable touches despite stray reflections, a hand
  hidden for a revolution, a body leaning on the wall, ray spacing of 58 mm at 4.6 m.
- **Alternatives:** process in the bridge (harder to tune live); a Worker (only adds copying).
- **Chosen:** `detect.js` → `tracker.js` → `pipeline.js`, pure functions (no DOM, no network), tuning values
  in `DEFAULTS` / `TRACKER_DEFAULTS` with their unit and reason. The bridge only reads the sensor.
- **Why:** pure code runs in Node, so the whole pipeline is replayed against a scripted fake wall (`bridge/fake.js`).
- **Limits:** one scan plane: hovering a finger's width from the wall counts, two hands on one ray hide each other (docs/GUIDE.md §14).
- **Tested:** `test/detect.test.js`, `tracker.test.js`, `pipeline.test.js` (480 revolutions of the visitor script).
- **Result (docs/GUIDE.md §10, measured on Apple silicon):** median 0.012 ms per revolution; no stray became a touch;
  worst calibration error 46 mm (0.8 % of the image); one hand tracked 95 %, three hands 100 % of the time.

## 3. Calibration: a homography in the raw lidar frame

- **Challenge:** map lidar millimetres to the projected image, whatever the projector's keystone.
- **Chosen:** four touched corners → a homography solved with Gauss-Jordan (8 unknowns), stored in the raw
  lidar frame (before rotate/mirror), validated by `calibrate()` on load. `project()` returns null past the horizon.
- **Alternatives:** a plain scale + offset (fails on a keystoned projection); a library (a dependency for ~40 lines).
- **Why raw frame:** rotating or mirroring the view later keeps the calibration valid.
- **Tested:** `test/detect.test.js` (homography, corner validation, the calibrator); the fake hand calibrates
  itself on its corner holds (`npm run dev:fake`).
- **Result:** with a saved calibration the wall restarts to live without a key press (AGENTS.md rule 7).

## 4. One particle engine for three experiences

- **Challenge:** the wall, the portal and the hallway must show the same system without three copies drifting apart.
- **Chosen:** `src/wall/engine.js` builds and runs the system; each page owns its renderer, input and loop and
  sets a few values before `createEngine()` (portal: `config.portal`; hallway: `applyHallway()` and its own
  hand-data writer, `network:`).
- **Alternatives:** a copy per page (WallDemoKinect started that way: behaviour was lost in the move and had to be restored, commit `dbcfc13`).
- **Limits:** a change in shared code must keep the wall's and portal's output identical and is checked on all three pages.
- **Tested:** `test/network.test.js`, `test/hallway.test.js`; browser checks of all three pages (section 11).

## 5. The hallway's sensor behind one message format, chosen per platform

- **Challenge:** the hallway was built for a Kinect v2 on Windows, but is developed on macOS, which has no Kinect SDK.
- **Chosen:** `src/hallway/tracking.js` with three providers (Kinect, webcam, simulator) that all send the Kinect
  bridge's messages; `pickSource()` picks by platform and `?kinect=`. Providers are dynamic imports.
- **Why:** nothing after `tracking.js` knows the sensor; MediaPipe (~22 MB) is never fetched on Windows and the Kinect client never on macOS.
- **Limits:** the webcam has no depth: everyone stands at 2.5 m and only sideways movement counts; ~8 results/s instead of 30 (docs/hallway.md).
- **Tested:** `test/hallway.test.js` (`pickSource`); browser: the simulator forms a material, the webcam path
  runs on Chromium's fake camera (~10 detections/s, 2026-12-12). **Not tested:** a real Kinect, a real person on a webcam.

## 6. The Kinect through a separate C# bridge process

- **Challenge:** the Kinect for Windows SDK 2.0 is a .NET library; a browser page cannot load it.
- **Chosen:** `kinect-bridge/` (C#, built with the compiler that comes with Windows, `build.bat`) sends people over a
  WebSocket on 127.0.0.1:8181; the desktop app starts it, restarts it when it stops and reuses one already running.
- **Why:** the page stays the same on both platforms; a crash in the SDK cannot take the page down; another PC's bridge can be used (`?kinect=ws://…`).
- **Limits:** Windows on Intel/AMD with USB 3.0 only; the bridge is unsigned (SmartScreen).
- **Tested:** `KinectBridge.exe --selftest`; the page's provider against a stand-in bridge with the same messages. **Not tested on hardware from this repository.**
- **Cleanup 2026-12:** each restart of the bridge added a `before-quit` listener that was never removed; now removed on exit (Windows only, checked by reading).

## 7. MediaPipe's person detector, in a worker

- **Challenge:** one point per person on the floor (the Kinect's SpineMid) for up to six people at 2–5 m, from a webcam.
- **Alternatives:** Pose or Hand Landmarker (more cost per frame, weaker multi-person detection at distance, and the hallway never uses hands).
- **Chosen:** ObjectDetector (EfficientDet-Lite0, category *person*), CPU delegate, in `detector.worker.js`; a box's centre is the point.
- **Why a worker:** a detection takes ~45 ms and the first call seconds; on the page that would stall the render loop (and trip the watchdog).
- **Limits:** weaker when people overlap; needs a lit hallway.
- **Tested:** browser with Chromium's fake camera (status *camera*, ~10 results/s). **Not measured:** detection quality with real people.

## 8. The webcam takes over when the Kinect runtime is missing

- **Challenge:** an installation PC without the Kinect runtime would show a hallway that never reacts.
- **Chosen:** the bridge reports the missing runtime; the panel counts down 10 s and switches to the webcam; both steps are logged.
- **Tested:** in software (commit `3a70bc5`). **Not tested** on a Windows PC without the runtime.

## 9. A three-layer watchdog for unattended days

- **Challenge:** a wall running for days meets GPU resets, stalled loops and slow leaks, with nobody there.
- **Chosen:** layer 1 in the page (`src/shared/watchdog.js`: device lost, no frame for 3.5 s, under 3 fps for 8 s,
  heap above 88 %); layers 2–3 in `electron/main.js` (heartbeat, crash events, a hidden replacement window swapped in on `ready`).
- **Why:** a browser reload shows a blank screen; the swap does not.
- **Tested:** Shift+W freezes the hallway on purpose and it recovers with its saved state (docs/hallway.md).
  docs/GUIDE.md §10: a 3-minute soak test kept the JS heap flat at ~250 MB. **Not measured:** multi-day runs.

## 10. WebGL2 fallback for the hallway only

- **Challenge:** hallway PCs can have old GPUs (an Intel HD 4000 has no Direct3D 12 driver, so no usable WebGPU).
- **Chosen:** `pickBackend()` uses WebGPU only with a real (non-fallback) adapter, else the previous WebGL2 field (`webgl.js`);
  the desktop app restarts on WebGL2 after a failed WebGPU start, and with 150 000 particles after repeated GPU failures.
- **Why only the hallway:** the wall and the portal need WGSL compute for their full look; a degraded wall is worse than a clear message.
- **Tested:** `?gl=webgl` in Chromium on macOS. **Not tested** on an old Windows GPU.

## 11. Cleanup 2026-12: small verified changes, no restructuring

- **Challenge:** a code-quality pass over all three experiences without changing what they do.
- **Audit findings:** no unreferenced files, no unused imports; a few copies (`?points=` parsing and the fullscreen key
  in all three pages); one listener leak (section 6); `npm run dev:fake` used POSIX shell syntax that fails on Windows;
  stale references to WallDemoKinect and to files that no longer exist; the README listed only macOS/Linux as computers.
- **Alternatives:** moving the platform code into `platform/windows/` and `platform/macos/` folders. Not done: the
  platform split already exists in three named places (`pickSource()`, `findPort()`, `electron/`), the moves would touch
  the installed experiences and every document without changing behaviour, and AGENTS.md forbids refactoring the
  wall and the portal for other work. Instead the split is documented (docs/GUIDE.md §9, AGENTS.md §5a).
- **Chosen:** `src/shared/page.js` (`particleCount()`, `toggleFullscreen()`) with `test/page.test.js`; the listener fix;
  `dev:fake` as `vite --mode fake`; corrected references; docs/GUIDE.md §9 *Windows and macOS*, AGENTS.md §5a, DESIGN.md §1a.
- **Tested (2026-12-12, Apple M4, macOS 27.2, Chrome for Testing 156, headless with a window, `npm run dev:fake`):**
  `npm test` 89/89, `npm run build` passes. Before → after, frames per second over 3 s (noisy, a headless window; use
  them to spot a regression, not as the event's numbers):

  | Page | Before | After | Checked |
  |---|---|---|---|
  | TouchWall `/` (400 000) | 39 | 42 | reaches *live*, fake touches arrive, 0 console errors |
  | TouchWall `/?points=200000` | — | 49 | `count` 200 000 |
  | LED portal `/portal.html` | 58 | 58.7 | renders, 0 errors |
  | Hallway `/hallway.html?kinect=sim` | 45 | 45 | WebGPU, a material gathers (0.27), 0 errors |
  | Hallway `/hallway.html` (webcam) | ~9.8 detections/s | ~10.4 | status *camera* on the fake camera |
  | Hallway `?kinect=sim&gl=webgl` | — | — | WebGL2 field, a material gathers, 0 errors |

  No performance change was intended: the changes are outside the render loops.
- **Still to test on Windows:** `npm run dev:fake` in cmd and PowerShell; the Kinect bridge restart without listener build-up;
  `COM` port detection; the hallway with a real Kinect.

## 12. The real LED portal: one image over two screens, a wake from a webcam

- **Challenge:** the portal was only a 3D model (for the jury). The real portal has two LED screens facing each
  other across a walk-through tunnel; it should also react to the people walking through, with a plain webcam.
- **Original:** `portal.html` rendered the wall image into a texture on a 3D model; phones only.
- **Alternatives:** a window per LED screen, each with its own particle simulation (double GPU work, two
  simulations that drift apart, and a webcam opens for one page only); drawing into a second window's canvas from
  one WebGPU device (not supported by three.js's renderer, fragile); the Kinect (the user's choice: a webcam, and
  the portal must also run on a Mac).
- **Chosen:** `?mode=led`: one simulation renders the 6 m wall image once; two quads show its halves in the two
  screens' places inside one borderless window spanning both displays (the hallway's span, limited to the two
  chosen displays; `?screens=` from `electron/main.js`). People: the hallway's webcam + MediaPipe provider with 2D
  matching (people walk one behind the other), their position along the tunnel only (`walkers.js`, the camera's
  camera's position chosen in the launcher: the middle of an LED screen, looking across), the hallway's smoothing (`people.js`), and per person two touch slots
  with strength 0 and a wake, one on each wall. The demo is the old page, moved unchanged into `demo.js`.
- **Why:** one simulation keeps both walls one system at the cost of one; no new code for detection or smoothing;
  the wall's shaders are untouched (the wake already exists, `src/wall/network.js` only takes an optional per-slot
  strength and radius, and the wall's output stays the same).
- **Limits:** position along the tunnel read linearly from the image (perspective makes what is far from the camera read slow;
  upgrade: a two-point calibration); four people at once (eight touch slots); two screens of different sizes are
  stretched to their halves; the spanning window needs the two LED displays next to each other in the display
  arrangement (and on macOS *Displays have separate Spaces* off).
- **Tested (2026-12-12, Apple M4, one display):** `test/portal.test.js` (walking to the exit flies along on both
  walls toward the exit, standing or leaving fades the wake, four people at most, `?screens=`, the wall network's
  wake unchanged for touches) and `test/launcher.test.js` (the set-up's checks and arguments); 97 tests pass.
  Headless Chromium: the demo renders as before (~56 fps); LED mode with the simulator (~55 fps, wakes mirrored on
  both screens) and Chromium's fake camera (status *camera*, ~19 detections/s, screens placed by `?screens=`), 0
  console errors; the wall (live) and the hallway (a material forms) unchanged. In Electron via the launcher: the
  set-up lists screens and cameras, refuses one screen twice, **Demo** starts the 3D view, **Start** runs LED mode
  with the saved set-up and falls back to the split main display when screen 2 is missing.
  **Not tested:** two real LED displays, a real person walking through under a real webcam, Windows.

## 13. The printed QR codes' rooms built into the release

- **Challenge:** the app is handed to Architect@Work; their staff install the release and expect the printed QR
  codes to work. Asking them to edit `settings.json` is not realistic.
- **Original:** no room codes in the release (it is public); each computer set `room` in `settings.json`.
- **Alternatives:** committing the codes in `.env` (public in the source and its history); a private build passed
  around by hand (no release, no CI check); a room field in the launcher (still a step for the user).
- **Chosen:** repository secrets `VITE_WALL_ROOM` and `VITE_PORTAL_ROOM`, passed to the release build only
  (`release.yml`; never to the Pages demo, which would otherwise join the event's rooms). A step refuses the release
  when one is missing or not a valid room (the Worker's pattern). `settings.json` `room` still overrides.
- **Limits:** the codes are readable by anyone who unpacks the installer, as by anyone who scans the printed QR code;
  phones can steer only the particle wall's materials. Changing a code means a new print and a new release.
- **Tested (2026-12-12):** a local `vite build` with the two variables in the environment builds them into the wall's
  and the portal's scripts (and a normal build does not keep them); the codes in `.env.local` match the pattern.
  The GitHub release run is checked after the secrets are set.

