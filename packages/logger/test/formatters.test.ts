import { describe, expect, it } from 'vitest';

import type { ILogEntry } from '../src/entry.js';
import { JSONLogFormatter, TextLogFormatter, type ITextLogFormatterOptions } from '../src/formatters.js';
import { entry, vectors } from './helpers.js';

interface IFormatVector {
	name: string;
	options?: ITextLogFormatterOptions;
	entry: Omit<ILogEntry, 'timestamp'> & { timestamp: string };
	expected: string;
}

const revive = (raw: IFormatVector['entry']): ILogEntry => ({ ...raw, timestamp: new Date(raw.timestamp) });

describe('TextLogFormatter', () => {
	it.each(vectors<IFormatVector[]>('format-text'))('$name', (vector) => {
		expect(new TextLogFormatter(vector.options).Format(revive(vector.entry))).toBe(vector.expected);
	});

	it('does not throw on an invalid date or unserializable metadata', () => {
		const metadata: Record<string, unknown> = { big: 1n };
		metadata['self'] = metadata;
		expect(new TextLogFormatter().Format(entry({ timestamp: new Date(Number.NaN), metadata }))).toBe(
			'[Invalid Date] [INFO] m {"big":"1","self":"[Circular]"}',
		);
	});
});

describe('JSONLogFormatter', () => {
	it.each(vectors<IFormatVector[]>('format-json'))('$name', (vector) => {
		expect(new JSONLogFormatter(vector.options).Format(revive(vector.entry))).toBe(vector.expected);
	});

	it('does not throw on an invalid date', () => {
		expect(new JSONLogFormatter().Format(entry({ timestamp: new Date(Number.NaN) }))).toContain('"timestamp":"Invalid Date"');
	});
});
