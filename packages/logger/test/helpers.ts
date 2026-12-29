import { readFileSync } from 'node:fs';

import { vi } from 'vitest';

import type { ILogEntry } from '../src/entry.js';
import { LogLevels } from '../src/levels.js';

export function vectors<T>(name: string): T {
	return JSON.parse(readFileSync(new URL(`../../../testdata/vectors/${name}.json`, import.meta.url), 'utf8')) as T;
}

export function entry(overrides: Partial<ILogEntry> = {}): ILogEntry {
	return {
		timestamp: new Date('2026-04-30T12:00:00.000Z'),
		level: LogLevels.INFO,
		context: [],
		message: 'm',
		metadata: {},
		...overrides,
	};
}

/** Silences console.error and returns the lines written to it. */
export function diagnostics(): string[] {
	const lines: string[] = [];
	vi.spyOn(console, 'error').mockImplementation((line: string) => void lines.push(line));
	return lines;
}
