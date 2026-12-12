import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkHallways, hallwayArgs } from '../electron/launcher/hallways.js';
import { checkPortal, DIRECTIONS as PORTAL_DIRECTIONS, portalArgs } from '../electron/launcher/portal.js';
import { DIRECTIONS as WALK_DIRECTIONS } from '../src/portal/walkers.js';

const kinect = { kinect: '', camera: '', display: 1, audio: 'HDMI 1' };
const webcam = { kinect: 'camera', camera: 'Logitech C920', display: 2, audio: 'HDMI 2' };

test('launcher hallways: a Kinect room and a webcam room on one Windows PC', () => {
	assert.deepEqual(checkHallways([kinect, webcam], 'win32'), { hallways: [kinect, webcam] });
	assert.deepEqual(hallwayArgs(webcam), ['--kinect=camera', '--camera=Logitech C920', '--display=2', '--audio=HDMI 2']);
	assert.deepEqual(hallwayArgs(kinect), ['--kinect=', '--display=1', '--audio=HDMI 1']);
});

test('launcher hallways: what cannot work is refused with a reason', () => {
	const error = (list, platform = 'win32') => checkHallways(list, platform).error;
	assert.match(error([kinect, { ...kinect, display: 2 }]), /one Kinect/);
	assert.match(error([kinect], 'darwin'), /Windows only/);
	assert.match(error([webcam, { ...webcam, camera: 'logitech c920', display: 3 }]), /same webcam/);
	assert.match(error([kinect, { ...webcam, display: 1 }]), /same screen/);
	assert.match(error([{ ...webcam, camera: ' ' }]), /choose a webcam/);
	assert.match(error([{ ...kinect, kinect: 'ws://x' }]), /unknown input/);
	assert.match(error([]), /1 to 4/);
	assert.match(error('nope'), /1 to 4/);
	assert.match(error([kinect, webcam, webcam, webcam, webcam]), /1 to 4/);
});

test('launcher hallways: cleaned before use', () => {
	const [h] = checkHallways([{ kinect: 'sim', camera: 'left over', display: '2', audio: '  TV  ' }], 'darwin').hallways;
	assert.deepEqual(h, { kinect: 'sim', camera: '', display: 2, audio: 'TV' });
});

test('launcher portal: two different LED screens, a known input and walking direction', () => {
	const good = { left: 1, right: 2, input: 'camera', camera: ' Logitech C920 ', direction: 'up' };
	assert.deepEqual(checkPortal(good).portal, { left: 1, right: 2, input: 'camera', camera: 'Logitech C920', direction: 'up' });
	assert.equal(checkPortal({ ...good, input: 'sim', camera: 'left over' }).portal.camera, '', 'no camera without the webcam');
	assert.equal(checkPortal({ ...good, camera: '' }).portal.camera, '', 'the default camera');
	assert.match(checkPortal({ ...good, right: 1 }).error, /two different screens/);
	assert.match(checkPortal({ ...good, left: 0 }).error, /left and the right/);
	assert.match(checkPortal({ ...good, right: 2.5 }).error, /left and the right/);
	assert.match(checkPortal({ ...good, input: 'kinect' }).error, /unknown camera input/);
	assert.match(checkPortal({ ...good, direction: 'sideways' }).error, /walking direction/);
	for (const bad of [null, 'portal', [good]]) assert.match(checkPortal(bad).error, /no settings/);
	assert.deepEqual([...PORTAL_DIRECTIONS].sort(), [...WALK_DIRECTIONS].sort(), 'the same directions as the page');
});

test('launcher portal: the LED installation with its set-up, or the demo', () => {
	const p = { left: 2, right: 3, input: 'camera', camera: 'C920', direction: 'down' };
	assert.deepEqual(portalArgs(p), ['--mode=led', '--left=2', '--right=3', '--input=camera', '--camera=C920', '--direction=down']);
	assert.deepEqual(portalArgs(null), ['--mode=led'], 'not set up: the portal\'s own settings.json');
	assert.deepEqual(portalArgs(p, true), ['--mode=demo']);
});
