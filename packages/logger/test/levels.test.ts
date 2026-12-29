import { describe, expect, it, vi } from 'vitest';

import { Report } from '../src/diagnostics.js';
import { LoggerError } from '../src/errors.js';
import { LogLevelFilter, LogLevels, LogLevelsFromString, LogLevelToNumber } from '../src/levels.js';
import { diagnostics, entry, vectors } from './helpers.js';

const { valid, invalid } = vectors<{
	valid: { input: string; level: string }[];
	invalid: { input: string; message: string }[];
}>('levels');

describe('LogLevels', () => {
	it('keeps the 4.2.1 names and values', () => {
		expect(Object.entries(LogLevels)).toEqual(
			['VERBOSE', 'DEBUG', 'INFO', 'WARN', 'ERROR', 'FATAL', 'SILENT'].map((name) => [name, name.toLowerCase()]),
		);
	});

	it.each(valid)('parses $input', ({ input, level }) => {
		expect(LogLevelsFromString(input)).toBe(level);
	});

	it.each(invalid)('rejects $input', ({ input, message }) => {
		expect(() => LogLevelsFromString(input)).toThrow(new LoggerError(message, 'INVALID_LOG_LEVEL'));
		expect(() => LogLevelsFromString(input)).toThrow(expect.objectContaining({ message, code: 'INVALID_LOG_LEVEL' }) as Error);
	});

	it('orders the levels', () => {
		const numbers = Object.values(LogLevels).map(LogLevelToNumber);
		expect(numbers).toEqual([...numbers].sort((a, b) => a - b));
		expect(() => LogLevelToNumber('loud' as LogLevels)).toThrow(LoggerError);
	});

	it('filters by minimum level', () => {
		const filter = LogLevelFilter(LogLevels.WARN);
		expect(filter(entry({ level: LogLevels.INFO }))).toBe(false);
		expect(filter(entry({ level: LogLevels.WARN }))).toBe(true);
		expect(filter(entry({ level: LogLevels.FATAL }))).toBe(true);
	});

	it('passes nothing at SILENT', () => {
		const filter = LogLevelFilter(LogLevels.SILENT);
		for (const level of Object.values(LogLevels)) expect(filter(entry({ level }))).toBe(false);
	});
});

describe('Report', () => {
	it('writes one sanitized line with a cut detail', () => {
		const lines = diagnostics();
		Report('failed', new Error(`a\n${'x'.repeat(600)}`));
		expect(lines).toHaveLength(1);
		expect(lines[0]).toBe(`failed: a\\n${'x'.repeat(509)}...[truncated]`);
	});

	it('never throws', () => {
		const lines = diagnostics();
		const hostile = new Error('x');
		Object.defineProperty(hostile, 'message', {
			get() {
				throw new Error('no');
			},
		});
		Report('failed', hostile);
		expect(lines).toEqual(['failed: <unprintable error>']);
		vi.spyOn(console, 'error').mockImplementation(() => {
			throw new Error('broken console');
		});
		expect(() => Report('failed')).not.toThrow();
	});

	it('does not recurse through a patched console.error', () => {
		let calls = 0;
		vi.spyOn(console, 'error').mockImplementation(() => {
			calls += 1;
			Report('again');
		});
		Report('once');
		expect(calls).toBe(1);
	});
});
