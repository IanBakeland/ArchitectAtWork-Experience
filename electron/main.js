// ─── TouchWall desktop app: Electron main process ───────────────────────────────────────────
// One main process, three apps (package.json "build", docs/GUIDE.md "Desktop apps"):
//   wall     the touch wall (index.html) with the LiDAR bridge inside the app
//   portal   the LED portal (portal.html): mode "led" over the two LED screens with a webcam, or "demo"
//            (the 3D model, for the jury)
//   hallway  the hallway screen (hallway.html), people walking past; on Windows it starts the
//            Kinect bridge (kinect-bridge/) and keeps it running
// The app is a kiosk that runs for days. This file keeps it alive:
//   - serves the built pages (dist/) and the LiDAR bridge on 127.0.0.1, so the page works offline,
//     WebGPU gets a secure origin and no firewall prompt appears
//   - layers 2 and 3 of the watchdog (layer 1 is src/shared/watchdog.js in the page): it watches the
//     page's heartbeat and Chromium's crash events, and restarts by preparing a hidden replacement
//     window that is only shown once it has drawn, so the wall never goes blank
//   - keeps the screen awake, starts full screen, allows one instance only
// Ported from WindowsKinectProjects (WallDemoKinect/main.js), same watchdog design.

import { app, BrowserWindow, ipcMain, powerSaveBlocker, screen, session, systemPreferences } from 'electron';
import { execFile, spawn } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { connect } from 'node:net';
import { dirname, extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url)); // the app folder (inside app.asar when installed)
const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
const arg = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? null;

// which app: baked into package.json by the portal and hallway builds (extraMetadata), --app= in development
const APPS = {
	wall: { name: 'TouchWall', page: 'index.html', port: 4180, title: 'TouchWall · A@W Materiaalmuur' },
	portal: { name: 'TouchWall LED Portal', page: 'portal.html', port: 4190, title: 'TouchWall · A@W LED portal' },
	hallway: { name: 'TouchWall Hallway', page: 'hallway.html', port: 4200, title: 'TouchWall · A@W hallway' },
};
const wanted = arg('app') ?? pkg.touchwallApp;
const MODE = Object.hasOwn(APPS, wanted ?? '') ? wanted : 'wall';
// The hallway can run more than once on one PC (a TV per room, the launcher starts them): --instance=2…
// gets its own name, so its own user folder (settings, logs, the page's storage), single-instance lock,
// watchdog and port. 1 is the hallway as it always was.
const INSTANCE = MODE === 'hallway' ? Math.min(9, Math.max(1, Math.floor(Number(arg('instance'))) || 1)) : 1;
const APP = INSTANCE === 1 ? APPS[MODE] : {
	...APPS.hallway,
	name: `${APPS.hallway.name} ${INSTANCE}`,
	port: APPS.hallway.port + 10 * (INSTANCE - 1),
	title: `${APPS.hallway.title} ${INSTANCE}`,
};

// Its own user folder (settings, calibration, logs, the page's localStorage), also with `electron .`
app.setName(APP.name);
app.setPath('userData', join(app.getPath('appData'), APP.name));

// ─── Watchdog settings and state (as WallDemoKinect) ──────────────────────────────────────────
const WATCHDOG = {
	checkMs: 1500,           // how often the main process checks the page
	heartbeatTimeoutMs: 6500, // no heartbeat for this long: the page is frozen
	startupGraceMs: 60000,   // first heartbeat after loading ~200 photos and compiling the shaders
	swapTimeoutMs: 20000,    // show a replacement window after this long even if it is not ready
	cooldownMs: 2500,        // between two restarts
};
const state = { lastHeartbeat: 0, createdAt: 0, alive: false, restarting: false, lastRestart: 0, restarts: 0 };
let active = null;       // the window on screen
let replacement = null;  // the hidden window that will take over
let quitting = false;

// ─── Log: console and a file in the user folder, so a problem at the fair can be read later ───
const LOG_DIR = join(app.getPath('userData'), 'logs');
mkdirSync(LOG_DIR, { recursive: true });
function log(level, msg, meta) {
	const line = `[${new Date().toISOString()}] [${level.toUpperCase()}] ${msg}${meta ? ` ${JSON.stringify(meta)}` : ''}`;
	console.log(line);
	try {
		appendFileSync(join(LOG_DIR, 'watchdog.log'), `${line}\n`);
	} catch {
		// disk full or locked: keep running
	}
}

// ─── Settings: settings.json in the user folder, created on the first start ─────────────────────
// room        the room code of a printed QR code; empty = the one built in (the release: the printed codes,
//             repository secrets), else the page makes one and keeps it.
//             Never in the build: the release is public (docs/GUIDE.md, Phones online).
// lidar       wall only: "" auto-detect, "fake", "off", or a serial port (/dev/cu.usbserial-…, COM3)
// sensor      wall only, the ESP32 distance sensor: "" auto-detect, "off", or a serial port
// input       wall only: "lidar" or "mouse"
// kinect      hallway only: "" by platform (Windows: the Kinect on this PC, the app starts its bridge;
//             macOS: the webcam), "camera", "sim", "off", or ws://<ip>:8181 (start-bridge-for-other-computer.bat)
// points      hallway only: particles, 0 = the wall's 400 000 (a slow GPU: 250000)
// webgl       hallway only: true = the WebGL2 field even where WebGPU works
// span        hallway only: true = one window across every display (two TVs side by side), not full screen
// camera      hallway only: the webcam to use, part of its name ("" the system's default)
// display     hallway only: the screen, 1, 2… from left to right (0 = the main display)
// audio       hallway only: the sound output, part of its name, e.g. the HDMI of the TV ("" the default)
// mode        portal only: "led" (the installation, the default) or "demo" (the 3D model)
// left, right portal only, led: the left and the right LED screen, 1, 2… from left to right (0 = none: the
//             window's two halves, e.g. one wide LED output). One borderless window covers both.
// input       portal only, led: "camera" (a webcam + MediaPipe, never a Kinect), "sim" or "off"
// camera      portal only, led: the webcam, part of its name ("" the system's default)
// direction   portal only, led: which way someone walking from the entrance to the exit moves in the
//             camera image: "right" (camera on the left LED screen, looking across), "left" (on the right one),
//             "up" (above the entrance, looking in) or "down" (above the exit)
// fullscreen  start full screen (F toggles it)
const SETTINGS_FILE = join(app.getPath('userData'), 'settings.json');
const DEFAULTS = {
	wall: { room: '', lidar: '', sensor: '', input: 'lidar', fullscreen: true },
	portal: { room: '', mode: 'led', left: 0, right: 0, input: 'camera', camera: '', direction: 'right', fullscreen: true },
	hallway: { kinect: '', camera: '', display: 0, audio: '', points: 0, webgl: false, span: false, fullscreen: true },
}[MODE];
function readSettings() {
	let saved = {};
	try {
		saved = JSON.parse(readFileSync(SETTINGS_FILE, 'utf8'));
	} catch {
		writeFileSync(SETTINGS_FILE, `${JSON.stringify(DEFAULTS, null, '\t')}\n`);
	}
	const s = { ...DEFAULTS, ...saved };
	// command line wins (development, a shortcut with arguments)
	for (const key of Object.keys(DEFAULTS)) if (arg(key) !== null) s[key] = arg(key);
	s.fullscreen = s.fullscreen === true || s.fullscreen === 'true';
	if (MODE === 'hallway') {
		s.webgl = s.webgl === true || s.webgl === 'true';
		s.span = s.span === true || s.span === 'true';
		s.display = Math.max(0, Math.floor(Number(s.display)) || 0);
		s.camera = String(s.camera ?? '');
		s.audio = String(s.audio ?? '');
		s.points = Math.max(0, Math.floor(Number(s.points)) || 0);
	}
	if (MODE === 'portal') {
		s.mode = s.mode === 'demo' ? 'demo' : 'led';
		s.left = Math.max(0, Math.floor(Number(s.left)) || 0);
		s.right = Math.max(0, Math.floor(Number(s.right)) || 0);
		s.input = ['camera', 'sim', 'off'].includes(s.input) ? s.input : 'camera';
		s.camera = String(s.camera ?? '');
		s.direction = ['up', 'down', 'left', 'right'].includes(s.direction) ? s.direction : 'right';
	}
	return s;
}
const settings = readSettings();

// ─── The local server: the built pages + the LiDAR bridge, on 127.0.0.1 only ─────────────────
const DIST = join(ROOT, 'dist');
const TYPES = {
	'.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
	'.json': 'application/json', '.csv': 'text/csv; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png',
	'.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.woff2': 'font/woff2', '.ico': 'image/x-icon',
	// the hallway's webcam test (MediaPipe): a module, and WebAssembly that compiles while it streams
	'.mjs': 'text/javascript; charset=utf-8', '.wasm': 'application/wasm',
};

async function serveFile(req, res) {
	try {
		// throws on a malformed %-escape: answered with 404 below, like a missing file
		const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
		// normalize() resolves ../ first, then the leading separators go: never outside dist/
		const file = join(DIST, normalize(path === '/' ? `/${APP.page}` : path).replace(/^([/\\]|\.\.)+/, ''));
		const body = await readFile(file);
		res.writeHead(200, { 'Content-Type': TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream' });
		res.end(body);
	} catch {
		res.writeHead(404).end('not found');
	}
}

async function startServer() {
	let bridge = null;
	if (MODE === 'wall' && settings.input !== 'mouse' && settings.lidar !== 'off') {
		const { createBridge } = await import('../bridge/server.js');
		bridge = createBridge({
			fake: settings.lidar === 'fake',
			device: settings.lidar === 'fake' ? '' : settings.lidar,
			sensor: settings.sensor,
			calibration: join(app.getPath('userData'), 'calibration.json'),
		});
		app.on('before-quit', bridge.stop);
	}
	const server = createServer((req, res) => {
		if (bridge) bridge.handle(req, res, () => serveFile(req, res));
		else serveFile(req, res);
	});
	// A fixed port keeps the page's origin, and so its localStorage (the kept room code), the same
	// on every start. Taken (another program, a second copy in development): try the next ones.
	for (let port = APP.port; port < APP.port + 10; port++) {
		const ok = await new Promise((resolve) => {
			server.once('error', () => resolve(false));
			server.listen(port, '127.0.0.1', () => resolve(true));
		});
		if (ok) {
			log('info', `serving ${MODE} on http://127.0.0.1:${port}/`, { lidar: bridge ? settings.lidar || 'auto' : 'off' });
			return port;
		}
	}
	throw new Error(`no free port from ${APP.port}`);
}

let origin = '';
function pageUrl() {
	const q = new URLSearchParams({ restarts: String(state.restarts) });
	if (settings.room) q.set('room', settings.room);
	if (MODE === 'wall' && settings.input === 'mouse') q.set('input', 'mouse');
	if (MODE === 'portal') {
		q.set('mode', settings.mode);
		if (settings.mode === 'led') {
			q.set('input', settings.input);
			if (settings.camera) q.set('camera', settings.camera);
			q.set('direction', settings.direction);
			const screens = ledScreens();
			if (screens) q.set('screens', screens);
		}
	}
	if (MODE === 'hallway') {
		// empty: the page picks by platform (src/hallway/tracking.js), the same ws://127.0.0.1:8181 on Windows
		if (settings.kinect) q.set('kinect', settings.kinect);
		if (settings.camera) q.set('camera', settings.camera);
		if (settings.audio) q.set('audio', settings.audio);
		if (gpu.points) q.set('points', String(gpu.points));
		if (gpu.webgl) q.set('gl', 'webgl');
	}
	return `${origin}/${APP.page}?${q}`;
}

// ─── Hallway: the GPU fallbacks and the Kinect bridge (from WallDemoKinect/main.js) ──────────
// After a failed WebGPU start the page runs its WebGL2 field until the app restarts; after two GPU
// failures in a row it gets fewer particles (measured: 400k ≈ 33 fps on an Apple M4, 150k ≈ 44 fps).
const gpu = { points: MODE === 'hallway' ? settings.points : 0, webgl: MODE === 'hallway' && settings.webgl, failures: 0 };
function gpuFallback(reason) {
	if (MODE !== 'hallway') return;
	if (reason.includes('webgpu-init-failed') && !gpu.webgl) {
		gpu.webgl = true;
		log('warn', 'WebGPU failed to start, falling back to WebGL2');
	}
	if (!reason.includes('gpu')) return; // webgpu-init-failed, webgpu-device-lost, gpu-process-gone…
	gpu.failures += 1;
	if (gpu.failures >= 2 && (gpu.points === 0 || gpu.points > 150000)) {
		gpu.points = 150000;
		log('warn', 'falling back to 150k particles after repeated GPU errors');
	}
}

// KinectBridge.exe (C#, kinect-bridge/, needs the Kinect for Windows runtime 2.0) on this PC, restarted
// when it stops. The page connects to it itself (kinect.js); the bridge sends to every client, so a
// replacement window just connects too.
const KINECT_PORT = 8181;
function startKinectBridge() {
	if (MODE !== 'hallway' || settings.kinect || process.platform !== 'win32' || quitting) return;
	// One bridge per PC: a second one could not take the port and would crash every 3 s. One already
	// running (start-bridge.bat, another copy of the app) serves this page too; look again later.
	const probe = connect(KINECT_PORT, '127.0.0.1');
	probe.once('connect', () => {
		probe.destroy();
		log('info', `a Kinect bridge already listens on ${KINECT_PORT}, using it`);
		setTimeout(startKinectBridge, 10000);
	});
	probe.once('error', () => spawnKinectBridge());
}
function spawnKinectBridge() {
	const exe = [
		join(process.resourcesPath ?? '', 'kinect-bridge', 'KinectBridge.exe'), // installed app
		join(ROOT, 'kinect-bridge', 'bin', 'KinectBridge.exe'), // development, after build.bat
	].find((p) => existsSync(p));
	if (!exe) return log('error', 'KinectBridge.exe not found (kinect-bridge\\build.bat)');
	const child = spawn(exe, ['--port', String(KINECT_PORT)], { cwd: dirname(exe), windowsHide: true });
	log('info', `KinectBridge started (pid ${child.pid})`);
	const out = (d) => String(d).split(/\r?\n/).filter(Boolean).forEach((l) => log('info', `[KinectBridge] ${l}`));
	child.stdout.on('data', out);
	child.stderr.on('data', out);
	child.on('error', (err) => log('error', `KinectBridge failed to start: ${err.message}`));
	// one quit handler per running bridge: removed when it exits, or every restart would add one
	const kill = () => child.kill();
	app.on('before-quit', kill);
	child.on('exit', (code) => {
		app.off('before-quit', kill);
		if (quitting) return;
		log('warn', `KinectBridge stopped (code ${code}), restarting in 3 s`);
		setTimeout(startKinectBridge, 3000);
	});
}

// ─── Hallway: one window across all displays (span) ───────────────────────────────────────────
// Full screen covers one display. For two TVs side by side as one wall (extended desktop, no NVIDIA
// Mosaic / AMD Eyefinity) the window is borderless over the bounding box of every display and stays
// above the taskbar and the menu bar. The page draws one wall at that aspect (src/hallway/webgpu.js).
// macOS clips a window to one display while "Displays have separate Spaces" is on (System Settings,
// Desktop & Dock): checked at start, a warning in the log.
// The portal's LED mode spans the same way, over its two LED screens only (settings.left, settings.right).
const LED_SPAN = MODE === 'portal' && settings.mode === 'led' && settings.left > 0 && settings.right > 0;
const SPAN = (MODE === 'hallway' && settings.span) || LED_SPAN;
const sortedDisplays = () => screen.getAllDisplays().sort((a, b) => a.bounds.x - b.bounds.x || a.bounds.y - b.bounds.y);
// the portal's [left, right] LED displays, or null when one is not connected (then: the main display, split)
let ledWarned = 0; // displays connected when that was last logged: once per change, not per call
function ledDisplays() {
	const displays = sortedDisplays();
	const chosen = [displays[settings.left - 1], displays[settings.right - 1]];
	if (chosen.every(Boolean) && chosen[0] !== chosen[1]) return chosen;
	if (ledWarned !== displays.length) {
		ledWarned = displays.length;
		log('warn', `LED screens ${settings.left} and ${settings.right}: not both connected (${displays.length} are), `
			+ 'using the main display, split in two');
	}
	return null;
}
function spanBounds() {
	const all = (LED_SPAN ? (ledDisplays() ?? [screen.getPrimaryDisplay()]) : screen.getAllDisplays()).map((d) => d.bounds);
	const x = Math.min(...all.map((b) => b.x)), y = Math.min(...all.map((b) => b.y));
	const right = Math.max(...all.map((b) => b.x + b.width)), bottom = Math.max(...all.map((b) => b.y + b.height));
	return { x, y, width: right - x, height: bottom - y };
}
// settings.display: the window's screen, 1, 2… from left to right (then top to bottom). Not connected
// (a TV switched off): the main display, until it is back (placeWindows).
// ?screens= for the portal page: where the left and the right LED screen are in the spanning window, as
// shares of it (src/portal/walkers.js parseScreens). Absent: the page splits its window in two halves.
function ledScreens() {
	const chosen = LED_SPAN && ledDisplays();
	if (!chosen) return '';
	const box = spanBounds();
	const share = (v) => Math.min(1, Math.max(0, v)).toFixed(4);
	return chosen.flatMap(({ bounds: b }) => [
		share((b.x - box.x) / box.width), share((b.y - box.y) / box.height), share(b.width / box.width),
		share(b.height / box.height),
	]).join(',');
}
function displayBounds() {
	if (MODE !== 'hallway' || !settings.display) return null;
	const displays = sortedDisplays();
	const d = displays[settings.display - 1];
	if (!d) log('warn', `display ${settings.display} is not connected (${displays.length} are), using the main display`);
	return d?.workArea ?? null;
}
// a display came, went or changed: back onto the right one (span: across all of them)
function placeWindows() {
	const bounds = SPAN ? spanBounds() : displayBounds();
	if (!bounds) return;
	for (const w of [active, replacement]) {
		if (!w || w.isDestroyed()) continue;
		if (SPAN) {
			w.setBounds(bounds);
			continue;
		}
		const full = w.isFullScreen();
		if (full) w.setFullScreen(false);
		w.setBounds(bounds);
		if (full) w.setFullScreen(true);
	}
}
function checkSpaces() {
	if (process.platform !== 'darwin') return;
	execFile('defaults', ['read', 'com.apple.spaces', 'spans-displays'], (_err, out) => {
		if (String(out).trim() === '1') return;
		log('warn', 'span: macOS "Displays have separate Spaces" is on, so the window covers one display only. '
			+ 'Switch it off (System Settings, Desktop & Dock), then log out and in.');
	});
}

// ─── Windows and the seamless swap (watchdog layer 3) ─────────────────────────────────────────
function createWindow({ show, bounds, fullscreen }) {
	const win = new BrowserWindow({
		...(SPAN ? spanBounds() : (bounds ?? displayBounds() ?? { width: 1440, height: 900 })),
		fullscreen: SPAN ? false : fullscreen,
		...(SPAN && { frame: false, enableLargerThanScreen: true, resizable: false, movable: false, hasShadow: false }),
		show,
		backgroundColor: '#000000', // the wall is black: no white flash while a window loads
		autoHideMenuBar: true,
		title: APP.title,
		webPreferences: {
			preload: fileURLToPath(new URL('preload.cjs', import.meta.url)),
			contextIsolation: true,
			sandbox: true,
			nodeIntegration: false,
			backgroundThrottling: false, // a covered or unfocused window keeps drawing
		},
	});
	if (SPAN) {
		win.setAlwaysOnTop(true, 'screen-saver'); // above the taskbar and the menu bar
		win.setBounds(spanBounds()); // some systems fit a new window to one display first
	}
	// The page never opens other windows or leaves the app's own origin.
	win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
	win.webContents.on('will-navigate', (e, url) => {
		if (!url.startsWith(origin)) e.preventDefault();
	});

	win.webContents.on('render-process-gone', (_e, details) => {
		if (win === active) restart(`render-process-gone:${details.reason}`);
	});
	win.webContents.on('unresponsive', () => {
		if (win === active) restart('window-unresponsive');
	});
	win.webContents.on('did-fail-load', (_e, code, description) => {
		if (win !== active) return;
		log('error', 'page failed to load', { code, description });
		setTimeout(() => !win.isDestroyed() && win.loadURL(pageUrl()), 1000);
	});
	// F11 toggles full screen everywhere (F is the page's own key); Escape leaves it
	win.webContents.on('before-input-event', (e, input) => {
		if (input.type !== 'keyDown') return;
		if (input.key === 'F11' && !SPAN) {
			win.setFullScreen(!win.isFullScreen());
			e.preventDefault();
		}
	});
	win.on('closed', () => {
		// closed on purpose (X, Alt+F4, Cmd+Q): quit. A swap makes the new window active first.
		if (win === active && !quitting) app.quit();
		if (win === active) active = null;
		if (win === replacement) replacement = null;
	});
	win.loadURL(pageUrl());
	return win;
}

function restart(reason) {
	if (quitting || state.restarting) return;
	const now = Date.now();
	if (now - state.lastRestart < WATCHDOG.cooldownMs) return;
	state.restarting = true;
	state.lastRestart = now;
	state.restarts += 1;
	log('warn', `restart #${state.restarts}`, { reason });
	gpuFallback(reason);

	const old = active && !active.isDestroyed() ? active : null;
	const next = createWindow({ show: !old, bounds: old?.getBounds(), fullscreen: old ? old.isFullScreen() : settings.fullscreen });
	replacement = next;
	let done = false;
	const swap = (why) => {
		if (done || quitting) return;
		done = true;
		clearTimeout(timer);
		state.restarting = false;
		if (next.isDestroyed()) return;
		log('info', `swapping in the new window (${why})`);
		active = next;
		replacement = null;
		state.createdAt = Date.now();
		state.lastHeartbeat = Date.now();
		state.alive = false;
		next.show();
		next.focus();
		// the old one goes only once the new one is on screen
		if (old) setTimeout(() => !old.isDestroyed() && old.destroy(), 150);
	};
	const timer = setTimeout(() => swap('timeout'), WATCHDOG.swapTimeoutMs);
	next.swap = swap;
}

// ─── Watchdog layer 2: the main process watches the page ──────────────────────────────────────
function watch() {
	setInterval(() => {
		if (quitting || state.restarting) return;
		if (!active || active.isDestroyed()) return restart('no-window');
		const now = Date.now();
		if (!state.alive && now - state.createdAt > WATCHDOG.startupGraceMs) return restart('startup-timeout');
		if (state.alive && now - state.lastHeartbeat > WATCHDOG.heartbeatTimeoutMs) restart('heartbeat-timeout');
	}, WATCHDOG.checkMs);
}

const sender = (e) => BrowserWindow.fromWebContents(e.sender);
ipcMain.on('watchdog:heartbeat', (e) => {
	if (sender(e) !== active) return;
	state.lastHeartbeat = Date.now();
	state.alive = true;
});
ipcMain.on('watchdog:ready', (e) => {
	const win = sender(e);
	log('info', `page ready${state.restarts ? ` after restart #${state.restarts}` : ''}`);
	if (win && win === replacement) win.swap('ready');
	else if (win === active && !win.isVisible()) win.show();
});
ipcMain.on('watchdog:restart', (e, reason) => {
	if (sender(e) === active) restart(`page:${String(reason).slice(0, 200)}`);
});
ipcMain.on('watchdog:log', (_e, level, message) => log(String(level), `[page] ${String(message).slice(0, 2000)}`));

// ─── Start ────────────────────────────────────────────────────────────────────────────────────
// Stability on a GPU that runs for days, as WallDemoKinect
app.commandLine.appendSwitch('ignore-gpu-blocklist');
// the hallway's sound starts without a click: nobody clicks a hallway screen
if (MODE === 'hallway') app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-background-timer-throttling');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');

if (!app.requestSingleInstanceLock()) {
	app.quit(); // already running: the first copy comes to the front (below)
} else {
	app.on('second-instance', () => active?.focus());
	app.whenReady().then(async () => {
		// no camera, microphone, location…: only full screen, and the camera for the hallway's webcam
		// (?kinect=camera, and by default everywhere but Windows: src/hallway/tracking.js)
		// the Kinect ("" on Windows, ws://…) too: the page falls back to the webcam when the Kinect runtime
		// is missing (tracking.js). Nothing asks for the camera unless that happens.
		const webcam = settings.kinect !== 'sim' && settings.kinect !== 'off';
		// the portal's LED mode with a webcam (src/portal/led.js), never in its demo
		const camera = (MODE === 'hallway' && webcam)
			|| (MODE === 'portal' && settings.mode === 'led' && settings.input === 'camera');
		// span: no HTML full screen either (the page's F key), it would shrink the window to one display
		const allowed = (permission) => (permission === 'fullscreen' && !SPAN) || (camera && permission === 'media');
		// the sound output is found by its name, which a page only sees with a media *check*; no camera opens
		const checked = (permission) => allowed(permission) || (MODE === 'hallway' && settings.audio && permission === 'media');
		session.defaultSession.setPermissionRequestHandler((_wc, permission, done) => done(allowed(permission)));
		session.defaultSession.setPermissionCheckHandler((_wc, permission) => !!checked(permission));
		// macOS asks once per app before any page may use the camera
		if (camera && process.platform === 'darwin') {
			const asked = systemPreferences.askForMediaAccess('camera').catch(() => {});
			if (SPAN) await asked; // its prompt would sit under a window that stays above everything
		}
		const blocker = powerSaveBlocker.start('prevent-display-sleep');
		app.on('before-quit', () => powerSaveBlocker.stop(blocker));

		origin = `http://127.0.0.1:${await startServer()}`;
		log('info', `${APP.name} ${app.getVersion()} started`, { settings: SETTINGS_FILE });
		startKinectBridge();
		active = createWindow({ show: true, fullscreen: settings.fullscreen });
		if (SPAN) {
			checkSpaces();
			log('info', LED_SPAN ? 'span: one window across the two LED screens' : 'span: one window across all displays',
				spanBounds());
		}
		if (SPAN || (MODE === 'hallway' && settings.display)) {
			// a TV switched on or off, or another resolution; once the displays have settled. The portal's page
			// knows where its two screens are (?screens=): it starts again with the new places.
			let timer = null;
			const settled = LED_SPAN ? () => restart('LED screens changed') : placeWindows;
			const later = () => { clearTimeout(timer); timer = setTimeout(settled, 1000); };
			for (const event of ['display-added', 'display-removed', 'display-metrics-changed']) screen.on(event, later);
		}
		state.createdAt = Date.now();
		watch();
	});
}

// the GPU process is shared by every window: when it goes, the page has to start again
app.on('child-process-gone', (_e, details) => {
	log('error', `child process gone: ${details.type} (${details.reason})`);
	if (details.type === 'GPU' && !quitting) restart(`gpu-process-gone:${details.reason}`);
});
app.on('before-quit', () => {
	quitting = true;
});
app.on('window-all-closed', () => app.quit());
process.on('uncaughtException', (err) => log('error', `main process: ${err.stack ?? err.message}`));
process.on('unhandledRejection', (reason) => log('error', `main process: ${String(reason)}`));
