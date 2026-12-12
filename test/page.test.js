// src/shared/page.js: the ?points= parsing all three pages share.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { field } from '../src/shared/config.js';
import { particleCount } from '../src/shared/page.js';

const count = (query) => particleCount(new URLSearchParams(query));

test('?points=: a positive whole number, anything else the default', () => {
	assert.equal(count('points=150000'), 150000);
	assert.equal(count('points=1500.7'), 1500);
	for (const bad of ['', 'points=', 'points=0', 'points=-5', 'points=abc', 'points=0.5']) {
		assert.equal(count(bad), field.numPoints, bad);
	}
});
