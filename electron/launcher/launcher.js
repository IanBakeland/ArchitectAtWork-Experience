// The launcher page: draws the choice and the state it gets from the launcher (window.launcher, from
// preload.cjs). It decides nothing itself: the main process starts, stops and refuses.

const $ = (id) => document.getElementById(id);
const PHASE = { starting: 'is starting…', running: 'is running.', stopping: 'is stopping…' };
let current = null;

function draw(state) {
	current = state;
	const busy = state.phase !== 'idle';
	const running = state.experiences.find((e) => e.id === state.id);

	for (const e of state.experiences) {
		const card = document.querySelector(`[data-id="${e.id}"]`);
		const button = card.querySelector('.start');
		card.classList.toggle('current', e.id === state.id);
		card.querySelector('.input').textContent = e.input;
		button.disabled = busy;
		const set = card.querySelector('.set-up');
		if (set) set.disabled = busy;
		button.textContent = e.id === state.id && state.phase === 'starting' ? 'Starting…' : 'Start';
	}

	if (busy) $('setup').hidden = $('portal-setup').hidden = true;
	$('status').hidden = !busy;
	const name = state.demo ? `${running?.name} demo` : running?.name;
	if (busy) $('status-text').textContent = `${name} ${PHASE[state.phase]} ${state.shortcut} returns here.`;
	$('stop').disabled = state.phase === 'stopping';

	$('error').hidden = !state.error;
	$('error-text').textContent = state.error ?? '';
	$('error-folder').hidden = !state.failed;
	// a low window: what just changed stays in view
	if (busy || state.error) (state.error ? $('error') : $('status')).scrollIntoView({ block: 'nearest' });
}

function build(state) {
	const list = $('experiences');
	state.experiences.forEach((e, i) => {
		const card = $('card').content.firstElementChild.cloneNode(true);
		card.dataset.id = e.id;
		card.querySelector('img').src = `${e.id}.jpg`;
		card.querySelector('.number').textContent = String(i + 1).padStart(2, '0');
		card.querySelector('.input').textContent = e.input;
		card.querySelector('h2').textContent = e.name;
		card.querySelector('p').textContent = e.text;
		card.querySelector('.start').setAttribute('aria-label', `Start ${e.name}`);
		card.querySelector('.start').addEventListener('click', () => start(e.id));
		if (e.id === 'hallway' || e.id === 'portal') {
			const set = document.createElement('button');
			set.type = 'button';
			set.className = 'quiet set-up';
			set.textContent = 'Set up';
			set.setAttribute('aria-label', e.id === 'hallway' ? 'Set up the hallways: input, screen and sound'
				: 'Set up the portal: LED screens, camera, or start its demo');
			set.addEventListener('click', e.id === 'hallway' ? openSetup : openPortalSetup);
			card.querySelector('.actions').append(set);
		}
		list.append(card);
	});
	$('hint').textContent = `1 · 2 · 3 start · ${state.shortcut} returns here from an experience`;
}

async function start(id, demo = false) {
	const result = await window.launcher.start(id, demo);
	if (!result.ok && result.error) draw({ ...current, error: result.error });
}

$('stop').addEventListener('click', () => window.launcher.stop());
$('error-folder').addEventListener('click', () => current?.failed && window.launcher.folder(current.failed));
addEventListener('keydown', (e) => {
	// the keys belong to a set-up then
	if (!$('setup').hidden || !$('portal-setup').hidden || e.target.closest?.('select')) return;
	const chosen = current?.experiences[Number(e.key) - 1];
	if (chosen && current.phase === 'idle' && !e.repeat) start(chosen.id);
});

// ─── Hallway set-up: per hallway its input (Kinect, a webcam, simulator), screen and sound output ───
// The cameras and outputs are listed here by name (the launcher lets this page see the names, nothing is
// opened); the launcher checks and saves the choice (launcher/hallways.js) and starts them together.
let setup = null;

async function openSetup() {
	$('portal-setup').hidden = true;
	const [saved, devices] = await Promise.all([window.launcher.hallways(), navigator.mediaDevices.enumerateDevices()]);
	const named = (kind) => devices.filter((d) => d.kind === kind && d.label && !['default', 'communications'].includes(d.deviceId));
	setup = {
		...saved,
		windows: current.platform === 'win32',
		cameras: [...new Set(named('videoinput').map((d) => d.label))],
		outputs: [...new Set(named('audiooutput').map((d) => d.label))],
	};
	const main = saved.displays.find((d) => d.main)?.index ?? 1;
	const first = setup.windows ? { kinect: '' } : { kinect: 'camera', camera: setup.cameras[0] ?? '' };
	drawRooms(saved.hallways ?? [{ camera: '', ...first, display: main, audio: '' }]);
	$('setup-error').hidden = true;
	$('setup').hidden = false;
	$('setup').scrollIntoView({ block: 'nearest' });
}

// <select> options; a saved choice that is not there now (unplugged) stays, marked as such
function fill(select, options, value) {
	if (!options.some((o) => o.value === value)) options.push({ value, text: `${value} (not connected)` });
	select.replaceChildren(...options.map((o) => new Option(o.text, o.value, false, o.value === value)));
}

function drawRooms(rooms) {
	$('setup-rows').replaceChildren(...rooms.map((h, i) => {
		const row = $('room').content.firstElementChild.cloneNode(true);
		row.querySelector('.room-name').textContent = `Hallway ${i + 1}`;
		const inputs = [
			...(setup.windows ? [{ value: 'kinect', text: 'Kinect (this computer)' }] : []),
			...setup.cameras.map((c) => ({ value: `camera:${c}`, text: `Webcam: ${c}` })),
			{ value: 'sim', text: 'Simulator (no camera)' },
			{ value: 'off', text: 'None (ambient only)' },
		];
		const input = h.kinect === '' ? 'kinect' : h.kinect === 'camera' ? `camera:${h.camera}` : h.kinect;
		fill(row.querySelector('.room-input'), inputs, input);
		const screens = setup.displays.map((d) => ({
			value: String(d.index),
			text: `Screen ${d.index} · ${d.width} × ${d.height}${d.main ? ' (main)' : ''}${d.label ? ` · ${d.label}` : ''}`,
		}));
		fill(row.querySelector('.room-display'), screens, String(h.display || setup.displays.find((d) => d.main)?.index || 1));
		fill(row.querySelector('.room-audio'), [{ value: '', text: 'Default output' },
			...setup.outputs.map((o) => ({ value: o, text: o }))], h.audio);
		const remove = row.querySelector('.room-remove');
		remove.hidden = rooms.length === 1;
		remove.addEventListener('click', () => drawRooms(readRooms().filter((_, j) => j !== i)));
		return row;
	}));
	$('setup-add').hidden = rooms.length >= setup.max;
}

function readRooms() {
	return [...$('setup-rows').children].map((row) => {
		const input = row.querySelector('.room-input').value;
		return {
			kinect: input === 'kinect' ? '' : input.startsWith('camera:') ? 'camera' : input,
			camera: input.startsWith('camera:') ? input.slice(7) : '',
			display: Number(row.querySelector('.room-display').value),
			audio: row.querySelector('.room-audio').value,
		};
	});
}

$('setup-add').addEventListener('click', () => {
	const rooms = readRooms();
	const used = new Set(rooms.map((r) => r.display));
	const free = setup.displays.find((d) => !used.has(d.index))?.index ?? 1;
	const camera = setup.cameras.find((c) => !rooms.some((r) => r.camera === c)) ?? '';
	drawRooms([...rooms, { kinect: camera ? 'camera' : 'sim', camera, display: free, audio: '' }]);
});
$('setup-close').addEventListener('click', () => { $('setup').hidden = true; });
$('setup-save').addEventListener('click', async () => {
	const result = await window.launcher.saveHallways(readRooms());
	$('setup-error').hidden = result.ok;
	$('setup-error').textContent = result.error ?? '';
	if (result.ok) $('setup').hidden = true;
});

// ─── Portal set-up: its two LED screens, the webcam and where it hangs ───
// Checked and saved by the launcher (launcher/portal.js). Demo starts the 3D model instead (for the jury).
// Where the camera hangs gives the way people walk to the exit in its mirrored image (the page's ?direction=):
// on the left wall it faces right, so the entrance is right in its own image, left once mirrored: walking
// to the exit is left to right. On the right wall the other way round. Left and right as seen walking in.
const POSITIONS = [
	{ value: 'right', text: 'On the left LED screen, in the middle, looking across and down' },
	{ value: 'left', text: 'On the right LED screen, in the middle, looking across and down' },
	{ value: 'up', text: 'Above the entrance, looking in' },
	{ value: 'down', text: 'Above the exit, looking back' },
];

async function openPortalSetup() {
	$('setup').hidden = true;
	const [saved, devices] = await Promise.all([window.launcher.portal(), navigator.mediaDevices.enumerateDevices()]);
	const cameras = [...new Set(devices.filter((d) => d.kind === 'videoinput' && d.label).map((d) => d.label))];
	const p = saved.portal ?? {
		left: saved.displays[0]?.index ?? 1, right: saved.displays[1]?.index ?? 2,
		input: 'camera', camera: '', direction: 'right',
	};
	const screens = saved.displays.map((d) => ({
		value: String(d.index),
		text: `Screen ${d.index} · ${d.width} × ${d.height}${d.main ? ' (main)' : ''}${d.label ? ` · ${d.label}` : ''}`,
	}));
	fill($('portal-left'), [...screens], String(p.left));
	fill($('portal-right'), [...screens], String(p.right));
	const inputs = [
		{ value: 'camera:', text: 'Webcam: the default camera' },
		...cameras.map((c) => ({ value: `camera:${c}`, text: `Webcam: ${c}` })),
		{ value: 'sim', text: 'Simulator (no camera)' },
		{ value: 'off', text: 'None (phones only)' },
	];
	fill($('portal-input'), inputs, p.input === 'camera' ? `camera:${p.camera}` : p.input);
	fill($('portal-direction'), [...POSITIONS], p.direction);
	$('portal-error').hidden = true;
	$('portal-setup').hidden = false;
	$('portal-setup').scrollIntoView({ block: 'nearest' });
}

function readPortal() {
	const input = $('portal-input').value;
	return {
		left: Number($('portal-left').value),
		right: Number($('portal-right').value),
		input: input.startsWith('camera:') ? 'camera' : input,
		camera: input.startsWith('camera:') ? input.slice(7) : '',
		direction: $('portal-direction').value,
	};
}

$('portal-close').addEventListener('click', () => { $('portal-setup').hidden = true; });
$('portal-save').addEventListener('click', async () => {
	const result = await window.launcher.savePortal(readPortal());
	$('portal-error').hidden = result.ok;
	$('portal-error').textContent = result.error ?? '';
	if (result.ok) $('portal-setup').hidden = true;
});
$('portal-demo').addEventListener('click', () => {
	$('portal-setup').hidden = true;
	start('portal', true);
});

window.launcher.state().then((state) => {
	build(state);
	draw(state);
	window.launcher.onState(draw);
});
