import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkHallways, hallwayArgs } from '../electron/launcher/hallways.js';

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
