// Small page helpers shared by the three experiences (src/wall/main.js, src/portal/main.js,
// src/hallway/main.js). Browser only.

import { field } from './config.js';

// ?points= must be a positive whole number; anything else falls back to the default (field.numPoints).
export function particleCount(params) {
	const points = Math.floor(Number(params.get('points')));
	return points > 0 ? points : field.numPoints;
}

// F on every page. Can be refused (e.g. not started by a key press in some browsers): ignore that.
export function toggleFullscreen() {
	if (document.fullscreenElement) document.exitFullscreen();
	else document.documentElement.requestFullscreen().catch(() => {});
}
