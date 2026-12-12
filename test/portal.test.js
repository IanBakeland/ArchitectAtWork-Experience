// The LED portal's walkers (src/portal/walkers.js) and the wake they write into the wall's hand data
// (src/wall/network.js), npm test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { alongTunnel, createWalkers, parseScreens } from '../src/portal/walkers.js';
import { createNetwork } from '../src/wall/network.js';
import { parseConcepts, parseLibrary } from '../src/shared/library.js';
import { concepts as conceptCfg, connect, field, portal, reveal } from '../src/shared/config.js';

const wall = { x: 6, y: 2.5 };

// one person at image position uv(t) for `seconds`, 8 camera results a second, 60 frames a second
function walk(walkers, from, seconds, uv, direction = 'right') {
	let slots = null;
	for (let t = from; t < from + seconds; t += 1 / 60) {
		const sensorT = Math.floor(t * 8) / 8;
		slots = walkers.update(1 / 60, [{ slot: 0, uv: uv(sensorT) }], sensorT, wall, direction);
	}
	return slots;
}

test('portal: the image direction picks the coordinate along the tunnel', () => {
	assert.equal(alongTunnel([0.2, 0.7], 'right'), 0.2);
	assert.equal(alongTunnel([0.2, 0.7], 'left'), 0.8);
	assert.equal(alongTunnel([0.2, 0.7], 'down'), 0.7);
	assert.ok(Math.abs(alongTunnel([0.2, 0.7], 'up') - 0.3) < 1e-9);
});

test('portal: walking to the exit flies along on both LED walls, toward the exit on each', () => {
	const walkers = createWalkers(portal, 0.4);
	// 1.2 m/s from the entrance: u from 0.1 over the 3 m tunnel
	const slots = walk(walkers, 0, 1.5, (t) => [0.1 + 1.2 * t / portal.depth, 0.5]);
	const [left, right] = slots;
	assert.ok(left.wind > 0.8 && right.wind > 0.8, `a wake on both walls (${left.wind})`);
	assert.ok(left.vx > 0.8 && right.vx < -0.8, 'left wall toward x = 0 (+), right wall toward x = 0 (-)');
	assert.ok(Math.abs(left.x + right.x) < 1e-9, 'the same place in the tunnel on both walls');
	assert.ok(left.x < 0 && left.x > -3 && right.x > 0, 'each on its own half of the image');
	assert.equal(left.s, 0, 'never a touch: no room in the web, no material');
	assert.equal(left.wakeRadius, portal.walk.wakeRadius);
	assert.ok(slots.slice(2).every((s) => s.wind === 0), 'nobody else');
});

test('portal: someone standing in the tunnel, or gone, leaves no wake', () => {
	const walkers = createWalkers(portal, 0.4);
	walk(walkers, 0, 1, (t) => [0.2 + 0.4 * t, 0.5]);
	const still = walk(walkers, 1, 3, () => [0.6, 0.5]);
	assert.ok(still[0].wind < 0.05, `standing: the wake fades (${still[0].wind})`);
	walk(walkers, 4, 1, (t) => [0.2 + 0.4 * (t - 4), 0.5]);
	let slots = null;
	for (let i = 0; i < 120; i++) slots = walkers.update(1 / 60, [], 5 + i / 60, wall, 'right');
	assert.ok(slots[0].wind < 0.05, 'gone: the wake fades');
});

test('portal: only the first four people of the camera get a wake (two touch slots each)', () => {
	const walkers = createWalkers(portal, 0.4);
	const bodies = (t) => [0, 1, 2, 3, 4, 5].map((slot) => ({ slot, uv: [0.1 + 0.3 * t, 0.1 + slot * 0.15] }));
	let slots = null;
	for (let t = 0; t < 2; t += 1 / 30) slots = walkers.update(1 / 30, bodies(t), t, wall, 'right');
	assert.equal(slots.length, 8);
	assert.ok(slots.every((s) => s.wind > 0.5), 'all eight slots: four people');
});

test('portal: ?screens= gives two screen rectangles, the window halves when it is not valid', () => {
	const [l, r] = parseScreens('0,0,0.5,1,0.5,0,0.5,1');
	assert.deepEqual(l, { l: 0, t: 0, w: 0.5, h: 1 });
	assert.deepEqual(r, { l: 0.5, t: 0, w: 0.5, h: 1 });
	assert.deepEqual(parseScreens('0.6,0,0.4,0.9,0,0.1,0.6,0.9')[1], { l: 0, t: 0.1, w: 0.6, h: 0.9 });
	for (const bad of [null, '', '1,2,3', '0,0,0.5,1,0.5,0,0,1', '0,0,2,1,0.5,0,0.5,1', 'a,b,c,d,e,f,g,h']) {
		assert.deepEqual(parseScreens(bad), parseScreens('0,0,0.5,1,0.5,0,0.5,1'), String(bad));
	}
});

test('wall network: a touch\'s wake as before, a walker\'s with its own strength and radius', () => {
	const read = (f) => readFileSync(new URL(`../public/photos/${f}`, import.meta.url), 'utf8');
	const library = { ...parseLibrary(read('photos.csv'), read('groups.csv')), concepts: parseConcepts(read('concepts.csv')) };
	const network = createNetwork({ library, colours: [] });
	const touch = { x: 1, y: 0, s: 0.7, r: 0.4, vx: 0.5, vy: 0.1 };
	const walker = { x: -1, y: -0.2, s: 0, r: 0.4, vx: 1.1, vy: 0, wind: 0.9, wakeRadius: 0.9 };
	const empty = { x: 0, y: 0, s: 0, r: 0.4, vx: 0, vy: 0 };
	const cfg = { field, reveal, connect, concepts: { ...conceptCfg, on: false } };
	const slots = [touch, walker, ...Array.from({ length: 6 }, () => empty)];
	network.update({ dt: 0.1, now: 0, time: 1, slots, phones: [], wall, cfg });
	const d = network.texture.image.data;
	const col = (k) => [...d.slice((2 * 8 + k) * 4, (2 * 8 + k) * 4 + 4)];
	assert.deepEqual(col(0), [0.5, 0.1, 0.7, 0.45].map(Math.fround), 'a touch: its strength, 0.45 m');
	assert.deepEqual(col(1), [1.1, 0, 0.9, 0.9].map(Math.fround), 'a walker: its wind and radius');
});
