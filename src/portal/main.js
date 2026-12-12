// The LED portal page (portal.html): the touch wall's particle wall (engine.js) on the two LED walls of
// the walk-through portal, in one of two views:
//   ?mode=demo (the default)  demo.js: a 3D model of the portal to look around in, for the jury
//   ?mode=led                 led.js: the installation: the left half of the wall image on the left LED
//                             screen, the right half on the right one; a webcam above the portal makes
//                             the particles fly along with the people walking through it
// Both: the portal's own phones (VITE_PORTAL_ROOM, npm run qr-pdf -- --portal), so its printed QR code
// steers the portal and the wall's steers the wall, never both. Nobody touches the portal.
// ?room= overrides the room, ?points= the number of particles, like on the wall; F = full screen.

import * as THREE from 'three/webgpu';

import './portal.css';
import {
	concepts as conceptConfig, field, portal as portalConfig, reveal as revealConfig, zones as zoneConfig,
} from '../shared/config.js';
import { createEngine } from '../wall/engine.js';
import { frameDrawn, ready, recover, startWatchdog } from '../shared/watchdog.js';
import { particleCount, toggleFullscreen } from '../shared/page.js';
import { connectPhones } from '../wall/phoneLink.js';
import { wallRoom } from '../shared/phoneApi.js';

const canvas = document.querySelector('#portal');
const message = document.querySelector('#message');
const params = new URLSearchParams(location.search);
const LED = params.get('mode') === 'led';
document.body.classList.toggle('led', LED);

init().catch((err) => {
	console.error(err);
	showMessage(`Could not start: ${err.message}`);
	if (window.touchwallApp) recover(`start failed: ${err.message}`); // the desktop app tries again
});

async function init() {
	if (!navigator.gpu) {
		showMessage('This browser has no WebGPU. Use a recent Chrome, Edge or Safari 26.');
		return;
	}
	// the LED screens show the image 1:1, like the touch wall: no antialiasing to pay for
	const renderer = new THREE.WebGPURenderer({ canvas, antialias: !LED });
	await renderer.init();
	if (!renderer.backend.isWebGPUBackend) {
		showMessage('WebGPU could not start on this device (the particle wall needs WGSL compute).');
		return;
	}
	// No tone mapping: it would change the wall's colours. The demo encodes sRGB for the lit model (its LED
	// walls undo it, model.js); the LED screens get the wall's raw values, as the touch wall (main.js there).
	renderer.toneMapping = THREE.NoToneMapping;
	renderer.outputColorSpace = LED ? THREE.LinearSRGBColorSpace : THREE.SRGBColorSpace;
	renderer.setClearColor(0x000000, 1);
	// a GPU reset: start the page again (watchdog.js)
	renderer.onDeviceLost = (info) => {
		showMessage('The graphics card was reset. Restarting…');
		recover(`WebGPU device lost: ${info.message}`);
	};

	showMessage('Loading photos…');
	// this page only: other forms than the touch wall, and smaller materials, three per LED wall
	field.seed = portalConfig.seed;
	revealConfig.size = portalConfig.materialSize;
	revealConfig.hands = portalConfig.hands;
	zoneConfig.radius = portalConfig.zoneRadius;
	zoneConfig.drift = portalConfig.zoneDrift;
	conceptConfig.textHeight = portalConfig.textHeight;
	const engine = await createEngine({ renderer, count: particleCount(params), zoneSlots: portalConfig.slots });
	showMessage('');
	connectPhones({ room: wallRoom(import.meta.env.VITE_PORTAL_ROOM, 'aw_portal_room'), onZones: engine.zones.setAssignments });

	window.portal = { renderer, engine }; // for debugging in the browser console
	const view = LED
		? (await import('./led.js')).createLedView({ renderer, engine, params })
		: (await import('./demo.js')).createDemoView({ renderer, engine, canvas });

	window.addEventListener('keydown', (e) => {
		if (e.key.toLowerCase() === 'f') toggleFullscreen();
	});

	let time = 0;
	let last = performance.now();
	let frames = 0;
	renderer.setAnimationLoop(() => {
		frameDrawn();
		if (++frames === 2) ready(); // the first frame also compiles the shaders
		const now = performance.now();
		const dt = Math.min((now - last) / 1000, 0.1); // capped like the wall's
		last = now;
		time = (time + dt * field.flowSpeed) % 10000;
		view.frame(dt, now / 1000, time, engine.zones.update(dt, now / 1000));
	});
	startWatchdog();
}

function showMessage(text) {
	message.textContent = text;
	message.hidden = !text;
}
