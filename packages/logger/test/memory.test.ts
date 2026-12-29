import { describe, expect, it } from 'vitest';

import { LoggerError } from '../src/errors.js';
import type { LogFormatter } from '../src/formatters.js';
import { LogLevels } from '../src/levels.js';
import { MemoryTransport } from '../src/transports/memory.js';
import { diagnostics, entry } from './helpers.js';

describe('LogTransport', () => {
	it('applies filters in order and stops at the first refusal', () => {
		const calls: string[] = [];
		const transport = new MemoryTransport({
			filters: [() => (calls.push('a'), true), (e) => (calls.push('b'), e.level === LogLevels.ERROR), () => (calls.push('c'), true)],
		});
		transport.OnLogPosted(entry());
		expect(calls).toEqual(['a', 'b']);
		transport.OnLogPosted(entry({ level: LogLevels.ERROR }));
		expect(transport.GetEntryCount()).toBe(1);
	});

	it('copies its filters', () => {
		const transport = new MemoryTransport();
		const filters = [() => false];
		transport.SetFilters(filters);
		filters.length = 0;
		transport.filters.length = 0;
		transport.OnLogPosted(entry());
		expect(transport.GetEntryCount()).toBe(0);
	});

	it('flushes by default', async () => {
		await expect(new MemoryTransport().Flush()).resolves.toBeUndefined();
	});
});

describe('MemoryTransport', () => {
	it.each([0, -1, 1.5, 1_000_001, Number.NaN])('rejects maxEntries %s', (maxEntries) => {
		expect(() => new MemoryTransport({ maxEntries })).toThrow(LoggerError);
		expect(() => new MemoryTransport({ maxEntries })).toThrow(expect.objectContaining({ code: 'INVALID_MAX_ENTRIES' }) as Error);
	});

	it('evicts the oldest entry and returns a new array', () => {
		const transport = new MemoryTransport({ maxEntries: 3 });
		for (const message of ['1', '2', '3', '4', '5']) transport.OnPosted(entry({ message }));
		const logs = transport.GetLogs();
		expect(logs.map((log) => log.entry.message)).toEqual(['3', '4', '5']);
		expect(logs[0]?.formatted).toContain('[INFO] 3');
		logs.length = 0;
		expect(transport.GetEntryCount()).toBe(3);
		transport.Clear();
		expect(transport.GetLogs()).toEqual([]);
		transport.OnPosted(entry({ message: '6' }));
		expect(transport.GetEntryCount()).toBe(1);
	});

	it('defaults to 10,000 entries', () => {
		const transport = new MemoryTransport();
		for (let index = 0; index < 10_001; index++) transport.OnPosted(entry());
		expect(transport.GetEntryCount()).toBe(10_000);
	});

	it('drops an entry its formatter cannot format', () => {
		const lines = diagnostics();
		const formatter: LogFormatter = {
			Format: () => {
				throw new Error('boom');
			},
		};
		const transport = new MemoryTransport({ formatter });
		transport.OnPosted(entry());
		expect(transport.GetEntryCount()).toBe(0);
		expect(lines).toEqual(['[MemoryTransport] formatter error suppressed: boom']);
	});
});
