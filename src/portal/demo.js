// The portal's demo view (portal.html, the default; for the jury): a 3D model of the portal
// (model.js) whose two LED walls show the particle wall, seen from wherever you like. Unchanged from
// the original portal page; main.js owns the renderer, the engine, the phones and the loop.
//
// - Not touchable: clicks and drags only move the view.
// - Mouse: drag = look around (orbit), wheel = zoom, right-drag or shift-drag = move.
//   MacBook touchpad: two-finger swipe = look around, pinch = zoom (browsers send both as wheel
//   events, a pinch with ctrlKey). OrbitControls does the mouse and touch screens; the wheel is
//   handled here, because OrbitControls only zooms with it.
//   Double-click starts the view over.

import * as THREE from 'three/webgpu';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

import { field, MAX_TOUCHES, portal as portalConfig, touch as touchConfig, view } from '../shared/config.js';
import { createPortalModel } from './model.js';

// the view the page opens with (and double-click returns to): in front of the portal, a little to
// the side, so both LED walls and the depth of the tunnel show
const HOME = { position: new THREE.Vector3(1.1, 1.65, 6.6), target: new THREE.Vector3(0, 1.2, -0.3) };
// nobody touches the portal: every touch slot stays empty
const NO_TOUCH = Array.from({ length: MAX_TOUCHES }, () => ({ x: 0, y: 0, s: 0, r: touchConfig.radius, vx: 0, vy: 0 }));

// renderer: sRGB output for the lit model (main.js); the LED walls undo it (model.js), so they look like the wall.
// Returns { frame(dt, now, time, phones) }.
export function createDemoView({ renderer, engine, canvas }) {
	// the wall image on the LED walls: the whole 6 x 2.5 m wall (see config.portal)
	const wall = { x: field.wallSizeX, y: field.wallSizeY };
	const pixelRatio = Math.min(window.devicePixelRatio, view.maxPixelRatio);
	const imageW = Math.round(portalConfig.imageWidth * pixelRatio);
	const imageH = Math.round(imageW * wall.y / wall.x);
	const wallImage = new THREE.RenderTarget(imageW, imageH, {
		type: THREE.HalfFloatType,
		depthBuffer: false,
		// the LED walls are often seen at a slant: mipmaps and anisotropy keep the fine particles from shimmering
		generateMipmaps: true,
		minFilter: THREE.LinearMipmapLinearFilter,
		anisotropy: renderer.getMaxAnisotropy(),
	});
	engine.resize(imageW, imageH, wall);

	const scene = new THREE.Scene();
	scene.background = new THREE.Color(0x1c1d21); // a hall, lighter than the portal's black fronts
	scene.add(createPortalModel(wallImage.texture));
	const floor = new THREE.Mesh(
		new THREE.PlaneGeometry(40, 40).rotateX(-Math.PI / 2),
		new THREE.MeshStandardMaterial({ color: 0x2e2f33, roughness: 0.9 }),
	);
	scene.add(floor);
	// a dim hall, and the light the LED walls throw into the tunnel and onto the floor in front
	scene.add(new THREE.HemisphereLight(0xc8ccd8, 0x1c1d21, 1.2));
	const key = new THREE.DirectionalLight(0xffffff, 1.4);
	key.position.set(4, 6, 5);
	scene.add(key);
	const glow = new THREE.PointLight(0xffffff, 4, 8, 2);
	glow.position.set(0, portalConfig.height * 0.5, 0);
	scene.add(glow);

	const camera = new THREE.PerspectiveCamera(50, 1, 0.05, 100);
	const controls = new OrbitControls(camera, canvas);
	controls.enableDamping = true;
	controls.enableZoom = false;     // the wheel is ours (below)
	controls.minDistance = 0.4;      // close enough to stand inside the tunnel
	controls.maxDistance = 20;
	controls.maxPolarAngle = Math.PI * 0.495; // never under the floor
	function home() {
		camera.position.copy(HOME.position);
		controls.target.copy(HOME.target);
		controls.update();
	}
	home();
	canvas.addEventListener('dblclick', home);

	const offset = new THREE.Vector3();
	const spherical = new THREE.Spherical();
	// Wheel: a pinch (ctrlKey) or a mouse wheel zooms, a touchpad swipe looks around, in the same
	// direction as dragging. A mouse wheel moves in whole notches (wheelDeltaY a multiple of 120)
	// and never sideways; a touchpad sends a stream of small, uneven steps, in which one step
	// can look like a notch by chance: within such a stream (padUntil) it is a swipe too.
	let padUntil = 0;
	canvas.addEventListener('wheel', (e) => {
		e.preventDefault();
		const notchLike = e.deltaMode !== 0 || (e.deltaX === 0 && e.wheelDeltaY !== 0 && e.wheelDeltaY % 120 === 0);
		if (!notchLike) padUntil = e.timeStamp + 300;
		offset.subVectors(camera.position, controls.target);
		if (e.ctrlKey || (notchLike && e.timeStamp > padUntil)) {
			const factor = Math.exp(e.deltaY * (e.ctrlKey ? 0.01 : 0.0015));
			offset.setLength(THREE.MathUtils.clamp(offset.length() * factor, controls.minDistance, controls.maxDistance));
		} else {
			spherical.setFromVector3(offset);
			spherical.theta += e.deltaX * 0.004;
			spherical.phi = THREE.MathUtils.clamp(spherical.phi + e.deltaY * 0.004, 0.05, controls.maxPolarAngle);
			offset.setFromSpherical(spherical);
		}
		camera.position.copy(controls.target).add(offset);
	}, { passive: false });
	// Safari also sends its own pinch gesture: keep it from zooming the page
	document.addEventListener('gesturestart', (e) => e.preventDefault());

	function resize() {
		renderer.setPixelRatio(pixelRatio);
		renderer.setSize(window.innerWidth, window.innerHeight, false);
		camera.aspect = window.innerWidth / window.innerHeight;
		camera.updateProjectionMatrix();
	}
	window.addEventListener('resize', resize);
	resize();
	window.portal.camera = camera;
	window.portal.controls = controls;

	return {
		// the particle wall into the LED walls' image, then the portal around it
		frame(dt, now, time, phones) {
			renderer.setRenderTarget(wallImage);
			engine.frame({ dt, now, time, slots: NO_TOUCH, phones, wall });
			renderer.setRenderTarget(null);
			controls.update();
			renderer.render(scene, camera);
		},
	};
}
