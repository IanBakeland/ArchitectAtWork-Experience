// ─── Walkers: people walking through the portal → a wake on both LED walls ───────────────────
// A webcam hangs high at one end of the portal, looking down into it at an angle (tracking via the
// hallway's webcam provider, src/hallway/tracking.js; never a Kinect). Everyone it sees is a point in
// its image; only the position along the tunnel counts. That position and its speed (src/hallway/
// people.js, the hallway's own smoothing) become two touch slots with strength 0 and a wake: one on
// each LED wall, at the same place in the tunnel, so the particles on both walls fly along with them.
//
// The wall image is folded round the tunnel as in the 3D model (model.js): the left LED wall shows
// x = -wall/2 (the entrance end) … 0 (the exit end), the right wall 0 (exit) … +wall/2 (entrance). So
// walking from the entrance to the exit is +x on the left wall and -x on the right wall.
// Also the LED view's ?screens= (parseScreens). Pure: no DOM, no three.js; test/portal.test.js.

import { createPeople } from '../hallway/people.js';
import { CFG as HALLWAY } from '../hallway/config.js';

export const MAX_WALKERS = 4; // two touch slots each (MAX_TOUCHES = 8); a 5th and 6th person are ignored
export const DIRECTIONS = ['right', 'down', 'left', 'up']; // entrance → exit in the camera image

// Where along the tunnel a point of the camera image is: 0 = the entrance, 1 = the exit.
// direction = which way someone walking from the entrance to the exit moves in the camera image.
// ponytail: linear in the image; perspective makes what is far from the camera smaller (across the tunnel:
// the far wall, from an end: the far end), so speeds there read lower. A calibration (image positions of the
// entrance and the exit) is the upgrade.
export function alongTunnel([u, v], direction) {
	if (direction === 'down') return v;
	if (direction === 'left') return 1 - u;
	if (direction === 'up') return 1 - v;
	return u;
}

// cfg = config.portal (depth, walk), touchRadius = config.touch.radius (unused by a wake, kept valid)
export function createWalkers(cfg, touchRadius) {
	// the hallway's people logic with the tunnel as its floor: 1 m in the tunnel = 1 m along the walls
	// (scaled below), no ambient visitor (it would only gather, which the portal does not use)
	const people = createPeople({
		people: { ...HALLWAY.people, ambient: { ...HALLWAY.people.ambient, gap: Infinity } },
		kinect: { width: cfg.depth },
	});
	const samples = Array.from({ length: MAX_WALKERS }, () => ({ slot: 0, t: 0, x: 0, z: 0 }));
	const used = [];
	const slots = Array.from({ length: 2 * MAX_WALKERS }, () => ({
		x: 0, y: 0, s: 0, r: touchRadius, vx: 0, vy: 0, wind: 0, wakeRadius: cfg.walk.wakeRadius,
	}));

	// bodies = tracking.bodies ({ slot, uv }) or [] when stale, t = their sensor time (s), dt = frame time (s),
	// wall = the visible wall {x, y} (m), direction = DIRECTIONS[i]. Returns the 8 touch slots, reused.
	function update(dt, bodies, t, wall, direction) {
		used.length = 0;
		for (const b of bodies) {
			if (!b.uv || b.slot >= MAX_WALKERS) continue;
			const s = samples[used.length];
			s.slot = b.slot;
			s.t = t;
			s.x = (alongTunnel(b.uv, direction) - 0.5) * cfg.depth; // m from the middle of the tunnel
			used.push(s);
		}
		people.update(dt, used, cfg.depth);
		const half = wall.x / 2, scale = half / cfg.depth;
		for (let k = 0; k < MAX_WALKERS; k++) {
			const p = people.slots[k], left = slots[2 * k], right = slots[2 * k + 1];
			left.x = -half / 2 + p.x * scale;
			right.x = half / 2 - p.x * scale;
			left.vx = p.vx * scale;
			right.vx = -p.vx * scale;
			left.y = right.y = cfg.walk.y;
			left.wind = right.wind = p.wind * cfg.walk.strength;
		}
		return slots;
	}

	return { update, slots, people: people.slots };
}

const SPLIT = [0, 0, 0.5, 1, 0.5, 0, 0.5, 1]; // no ?screens=: the window's two halves

// ?screens= -> [left, right] as { l, t, w, h } shares of the window, or the two halves if it is not valid
export function parseScreens(text) {
	const n = String(text ?? '').split(',').map(Number);
	const ok = n.length === 8 && n.every((x) => Number.isFinite(x) && x >= 0 && x <= 1)
		&& n[2] > 0 && n[3] > 0 && n[6] > 0 && n[7] > 0;
	const [a, b, c, d, e, f, g, h] = ok ? n : SPLIT;
	return [{ l: a, t: b, w: c, h: d }, { l: e, t: f, w: g, h: h }];
}
