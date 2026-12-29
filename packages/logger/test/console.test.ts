import { describe, expect, it, vi } from 'vitest';

import { LogLevels } from '../src/levels.js';
import { ConsoleTransport } from '../src/transports/console.js';
import { diagnostics, entry } from './helpers.js';

describe('ConsoleTransport', () => {
	it.each([
		[LogLevels.VERBOSE, 'log'],
		[LogLevels.DEBUG, 'log'],
		[LogLevels.INFO, 'log'],
		[LogLevels.WARN, 'warn'],
		[LogLevels.ERROR, 'error'],
		[LogLevels.FATAL, 'error'],
	] as const)('writes %s with console.%s as one string', (level, method) => {
		const spy = vi.spyOn(console, method).mockImplementation(() => undefined);
		new ConsoleTransport().OnPosted(entry({ level, message: '%s %o' }));
		expect(spy.mock.calls).toEqual([[`[2026-04-30T12:00:00.000Z] [${level.toUpperCase()}] %s %o`]]);
	});

	it('drops SILENT', () => {
		const spies = (['log', 'warn', 'error'] as const).map((method) => vi.spyOn(console, method).mockImplementation(() => undefined));
		new ConsoleTransport().OnPosted(entry({ level: LogLevels.SILENT }));
		for (const spy of spies) expect(spy).not.toHaveBeenCalled();
	});

	it('reports a failing formatter and keeps working', () => {
		const lines = diagnostics();
		const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
		let fail = true;
		const transport = new ConsoleTransport({
			formatter: {
				Format: () => {
					if (fail) throw new Error('boom');
					return 'ok';
				},
			},
		});
		transport.OnPosted(entry());
		fail = false;
		transport.OnPosted(entry());
		expect(lines).toEqual(['[ConsoleTransport] OnPosted() error suppressed: boom']);
		expect(log.mock.calls).toEqual([['ok']]);
	});
});
