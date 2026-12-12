// The LED portal's set-up in the launcher (its settings.json "portal"): the two LED screens, the webcam
// above the portal and the way people walk through it in the camera's image. Checked here before it is
// saved or started, as it comes from the launcher page; passed to electron/main.js on its command line.
// The demo (the 3D model, for the jury) needs none of it. Pure: tested in test/launcher.test.js.

// which way someone walking from the entrance to the exit moves in the camera image (src/portal/walkers.js)
export const DIRECTIONS = ['up', 'down', 'left', 'right'];
const INPUTS = ['camera', 'sim', 'off'];

// -> { portal } (cleaned) or { error } (a sentence for the operator)
export function checkPortal(p) {
	if (!p || typeof p !== 'object' || Array.isArray(p)) return { error: 'Portal: no settings.' };
	const left = Number(p.left), right = Number(p.right);
	const screen = (n) => Number.isInteger(n) && n >= 1 && n <= 16;
	if (!screen(left) || !screen(right)) return { error: 'Portal: choose the left and the right LED screen.' };
	if (left === right) return { error: 'Portal: the left and the right LED screen must be two different screens.' };
	const input = String(p.input ?? '');
	if (!INPUTS.includes(input)) return { error: 'Portal: unknown camera input.' };
	const direction = String(p.direction ?? '');
	if (!DIRECTIONS.includes(direction)) return { error: 'Portal: choose the walking direction.' };
	const camera = input === 'camera' ? String(p.camera ?? '').trim().slice(0, 200) : '';
	return { portal: { left, right, input, camera, direction } };
}

// main.js command line arguments: the LED installation with this set-up, or the demo
export function portalArgs(p, demo = false) {
	if (demo) return ['--mode=demo'];
	if (!p) return ['--mode=led'];
	return ['--mode=led', `--left=${p.left}`, `--right=${p.right}`, `--input=${p.input}`, `--camera=${p.camera}`,
		`--direction=${p.direction}`];
}
