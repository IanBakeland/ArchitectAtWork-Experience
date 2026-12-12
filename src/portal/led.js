// The portal's LED view (portal.html?mode=led): the installation. One particle wall (one simulation, one
// camera), rendered once into an image whose left half goes to the left LED screen and right half to the
// right one, as in the 3D model (model.js): the outer edges of both are the portal's entrance end.
//
// The screens: ?screens=l,t,w,h,l,t,w,h, the left and the right LED screen as shares (0..1) of this
// window. The desktop app spans one window over the two chosen displays and passes where they are in it
// (electron/main.js); without it the window's left and right halves (a browser, one wide LED output).
//
// People walking through: ?input=camera (default) | sim | off, ?camera=<part of its name>, ?direction=
// right|down|left|up (which way someone going from the entrance to the exit moves in the camera image,
// default right: the camera hangs in the middle of the left LED screen, looking across and down; the
// launcher names these as camera positions). The webcam
// + MediaPipe of the hallway (src/hallway/tracking.js), never a Kinect. walkers.js turns them into a
// wake on both LED walls. Keys: D = debug view (camera image, people, the wakes), Shift+K = simulator.

import * as THREE from 'three/webgpu';
import { texture, uv, vec2 } from 'three/tsl';

import { field, portal as portalConfig, touch as touchConfig, view } from '../shared/config.js';
import { createTracking } from '../hallway/tracking.js';
import { createWalkers, DIRECTIONS, parseScreens } from './walkers.js';

export function createLedView({ renderer, engine, params }) {
	const screens = parseScreens(params.get('screens'));
	const direction = DIRECTIONS.includes(params.get('direction')) ? params.get('direction') : 'right';
	const input = ['camera', 'sim', 'off'].includes(params.get('input')) ? params.get('input') : 'camera';
	const tracking = createTracking(new URLSearchParams({
		kinect: input, camera: params.get('camera') ?? '', match: '2d',
	}));
	const walkers = createWalkers(portalConfig, touchConfig.radius);

	// the wall image: both screens side by side at their own resolution; the wall is 6 m wide (the two
	// 3 m LED walls), its height follows the screens' shape, as on the touch wall ('fill')
	const wall = { x: field.wallSizeX, y: field.wallSizeY };
	const wallImage = new THREE.RenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false });
	// a quad per screen showing its half; the camera spans the window in shares: x 0..1, y 1 (top)..0
	const scene = new THREE.Scene();
	const camera = new THREE.OrthographicCamera(0, 1, 1, 0, -1, 1);
	screens.forEach((s, i) => {
		const material = new THREE.MeshBasicNodeMaterial();
		// a render target's rows run top-down: flip v. Raw values out, as the touch wall.
		material.colorNode = texture(wallImage.texture, uv().mul(vec2(0.5, -1)).add(vec2(i * 0.5, 1)));
		const quad = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), material);
		quad.position.set(s.l + s.w / 2, 1 - (s.t + s.h / 2), 0);
		quad.scale.set(s.w, s.h, 1);
		scene.add(quad);
	});

	function resize() {
		const ratio = Math.min(window.devicePixelRatio, view.maxPixelRatio);
		renderer.setPixelRatio(ratio);
		renderer.setSize(window.innerWidth, window.innerHeight, false);
		const px = (s) => [Math.round(s.w * window.innerWidth * ratio), Math.round(s.h * window.innerHeight * ratio)];
		const [[lw, lh], [rw, rh]] = screens.map(px);
		// ponytail: two screens of different sizes are each stretched to their half; same-size LED walls assumed
		const w = Math.max(2, lw + rw), h = Math.max(1, lh, rh);
		wall.y = wall.x * h / w;
		wallImage.setSize(w, h);
		engine.resize(w, h, wall);
	}
	window.addEventListener('resize', resize);
	resize();

	// ─── Debug view (D): what the camera sees, the people in it, and their wakes on the screens ───
	const debug = createDebug(screens, direction);
	window.addEventListener('keydown', (e) => {
		if (e.key === 'K' && e.shiftKey) tracking.simulate(!tracking.sim);
		else if (e.key.toLowerCase() === 'd') debug.on = !debug.on;
	});
	Object.assign(window.portal, { tracking, walkers, screens, direction });

	return {
		frame(dt, now, time, phones) {
			const t = performance.now();
			const bodies = tracking.fresh(t) ? tracking.bodies : [];
			const slots = walkers.update(dt, bodies, tracking.t, wall, direction);
			renderer.setRenderTarget(wallImage);
			engine.frame({ dt, now, time, slots, phones, wall });
			renderer.setRenderTarget(null);
			renderer.render(scene, camera);
			tracking.setPreview(debug.on); // the camera image is only made while someone looks
			debug.draw(tracking, walkers, wall);
		},
	};
}

// A 2D canvas on top, empty unless D is on. Never shown to visitors otherwise (AGENTS.md rule 8).
function createDebug(screens, direction) {
	const canvas = document.createElement('canvas');
	canvas.id = 'debug';
	document.body.append(canvas);
	const ctx = canvas.getContext('2d');
	const ir = document.createElement('canvas');
	let image = null, shown = false;
	const state = { on: new URLSearchParams(location.search).has('debug') };

	state.draw = (tracking, walkers, wall) => {
		if (!state.on) {
			if (shown) { canvas.hidden = true; shown = false; }
			return;
		}
		if (!shown) { canvas.hidden = false; shown = true; }
		const W = innerWidth, H = innerHeight;
		if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
		ctx.clearRect(0, 0, W, H);
		ctx.font = '13px ui-monospace, Menlo, monospace';
		ctx.lineWidth = 2;

		// each walker's wake on both screens: a circle as wide as the wake, an arrow for its speed
		walkers.slots.forEach((s, k) => {
			if (s.wind < 0.01) return;
			const screen = screens[k % 2], half = wall.x / 2;
			const u = k % 2 === 0 ? (s.x + half) / half : s.x / half; // 0..1 across this screen
			const x = (screen.l + u * screen.w) * W, y = (screen.t + (0.5 - s.y / wall.y) * screen.h) * H;
			const pxPerM = screen.w * W / half;
			ctx.strokeStyle = ctx.fillStyle = `rgba(79, 195, 247, ${0.3 + 0.7 * s.wind})`;
			ctx.beginPath(); ctx.arc(x, y, s.wakeRadius * pxPerM, 0, Math.PI * 2); ctx.stroke();
			ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + s.vx * pxPerM, y); ctx.stroke();
		});

		// the camera image (mirrored, as the hallway's), top left of the left screen, with every person
		const box = { x: screens[0].l * W + 16, y: screens[0].t * H + 16, w: 320, h: 240 };
		ctx.fillStyle = '#101014';
		ctx.fillRect(box.x, box.y, box.w, box.h);
		const grey = tracking.ir;
		if (grey) {
			if (!image || image.width !== grey.w || image.height !== grey.h) {
				image = new ImageData(grey.w, grey.h);
				ir.width = grey.w; ir.height = grey.h;
			}
			for (let i = 0; i < grey.data.length; i++) {
				const v = grey.data[i], o = i * 4;
				image.data[o] = image.data[o + 1] = image.data[o + 2] = v; image.data[o + 3] = 255;
			}
			ir.getContext('2d').putImageData(image, 0, 0);
			ctx.drawImage(ir, box.x, box.y, box.w, box.h);
		}
		ctx.fillStyle = '#4fc3f7';
		for (const b of tracking.fresh(performance.now()) ? tracking.bodies : []) {
			if (!b.uv) continue;
			ctx.beginPath(); ctx.arc(box.x + b.uv[0] * box.w, box.y + b.uv[1] * box.h, 6, 0, Math.PI * 2); ctx.fill();
		}
		const people = walkers.people.filter((p, k) => k < 4 && p.seen).length;
		ctx.fillStyle = '#c9c3b3';
		const status = tracking.sim ? 'simulator' : tracking.status === 'camera'
			? `webcam ${tracking.detail} · ${tracking.fps.toFixed(0)}/s` : tracking.status;
		ctx.fillText(`${status} · ${people} walking`, box.x, box.y + box.h + 18);
		ctx.fillText(`entrance → exit in the image: ${direction} (the arrows point to the exit)`, box.x, box.y + box.h + 36);
	};
	canvas.hidden = true;
	return state;
}
