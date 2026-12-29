import { describe, expect, it } from 'vitest';

import { SanitizeControlChars } from '../src/sanitize.js';
import { vectors } from './helpers.js';

describe('SanitizeControlChars', () => {
	it.each(vectors<{ name: string; input: string; expected: string }[]>('sanitize'))('$name', ({ input, expected }) => {
		expect(SanitizeControlChars(input)).toBe(expected);
	});

	it('gives the same result when called again', () => {
		expect(SanitizeControlChars('a\n')).toBe(SanitizeControlChars('a\n'));
	});
});
