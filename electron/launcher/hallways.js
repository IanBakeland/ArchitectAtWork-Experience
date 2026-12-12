// The hallway rooms of the launcher (its settings.json "hallways"): one entry per hallway the launcher
// starts together on this PC, each with the hallway settings of electron/main.js it gets on its command
// line. Checked here before they are saved or started, as they come from the launcher page. Pure: tested
// in test/launcher.test.js.
export const MAX_HALLWAYS = 4;
// kinect: "" the Kinect on this PC (Windows), "camera" a webcam (camera = part of its name), "sim", "off"
const INPUTS = ['', 'camera', 'sim', 'off'];

// -> { hallways } (cleaned) or { error } (a sentence for the operator)
export function checkHallways(list, platform) {
	if (!Array.isArray(list) || list.length < 1 || list.length > MAX_HALLWAYS) {
		return { error: `Set up 1 to ${MAX_HALLWAYS} hallways.` };
	}
	const hallways = [];
	for (const [i, h] of list.entries()) {
		const name = `Hallway ${i + 1}`;
		if (!h || typeof h !== 'object') return { error: `${name}: no settings.` };
		const kinect = String(h.kinect ?? '');
		const camera = String(h.camera ?? '').trim().slice(0, 200);
		const audio = String(h.audio ?? '').trim().slice(0, 200);
		const display = Number(h.display ?? 0);
		if (!INPUTS.includes(kinect)) return { error: `${name}: unknown input.` };
		if (kinect === '' && platform !== 'win32') return { error: `${name}: the Kinect works on Windows only.` };
		if (kinect === 'camera' && !camera) return { error: `${name}: choose a webcam.` };
		if (!Number.isInteger(display) || display < 0 || display > 16) return { error: `${name}: unknown screen.` };
		hallways.push({ kinect, camera: kinect === 'camera' ? camera : '', display, audio });
	}
	// Microsoft's Kinect software drives one Kinect v2 per computer; a camera opens for one page at a time
	if (hallways.filter((h) => h.kinect === '').length > 1) {
		return { error: 'Only one hallway can use the Kinect: Microsoft\'s Kinect software supports one Kinect per computer.' };
	}
	const twice = (values) => values.find((v, i) => values.indexOf(v) !== i) !== undefined;
	if (twice(hallways.filter((h) => h.kinect === 'camera').map((h) => h.camera.toLowerCase()))) {
		return { error: 'Two hallways use the same webcam.' };
	}
	if (hallways.length > 1 && twice(hallways.map((h) => h.display))) return { error: 'Two hallways are on the same screen.' };
	return { hallways };
}

// the hallway settings of one room as main.js command line arguments. No camera chosen (a Kinect hallway):
// none passed, so the camera in that hallway's own settings.json is its webcam if the Kinect runtime is missing
export const hallwayArgs = (h) => [`--kinect=${h.kinect}`, ...(h.camera ? [`--camera=${h.camera}`] : []),
	`--display=${h.display}`, `--audio=${h.audio}`];
