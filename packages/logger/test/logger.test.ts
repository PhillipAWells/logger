import { afterEach, describe, expect, it } from 'vitest';

import { LoggerError } from '../src/errors.js';
import { LogLevels } from '../src/levels.js';
import { Logger } from '../src/logger.js';
import { LogManager } from '../src/manager.js';
import { MemoryTransport } from '../src/transports/memory.js';
import { diagnostics, entry } from './helpers.js';

function setup(): { manager: LogManager; memory: MemoryTransport } {
	const manager = new LogManager();
	const memory = new MemoryTransport();
	manager.RegisterTransport(memory);
	return { manager, memory };
}

afterEach(() => LogManager.Global.Reset());

describe('Logger', () => {
	it('posts to the global manager by default', () => {
		const memory = new MemoryTransport();
		LogManager.Global.RegisterTransport(memory);
		new Logger('a').Info('hi');
		expect(memory.GetLogs()[0]?.entry.context).toEqual(['a']);
	});

	it('has a method per level', () => {
		const { manager, memory } = setup();
		const logger = new Logger([], {}, manager);
		logger.Verbose('1');
		logger.Debug('2');
		logger.Info('3');
		logger.Warn('4');
		logger.Error('5');
		logger.Fatal('6');
		expect(memory.GetLogs().map((log) => log.entry.level)).toEqual(Object.values(LogLevels).slice(0, 6));
	});

	it('keeps context and metadata keys as plain metadata', () => {
		const { manager, memory } = setup();
		new Logger([], {}, manager).Info('m', { context: 'c', metadata: 1 });
		expect(memory.GetLogs()[0]?.entry.metadata).toEqual({ context: 'c', metadata: 1 });
		expect(memory.GetLogs()[0]?.entry.context).toEqual([]);
	});

	it('runs no callback and converts nothing when gated', () => {
		diagnostics();
		let calls = 0;
		const count = (): undefined => void calls++;
		const value = {
			get trap(): number {
				return ++calls;
			},
		};
		const { manager } = setup();
		manager.SetMinLevel(LogLevels.ERROR);
		new Logger(count, count, manager).Info('m', value);
		new Logger(count, count, new LogManager()).Error('m', value);
		manager.SetMinLevel(LogLevels.SILENT);
		new Logger(count, count, manager).Fatal('m', value);
		expect(calls).toBe(0);
	});

	it('evaluates callbacks on every call and contains their errors', () => {
		const lines = diagnostics();
		const { manager, memory } = setup();
		let n = 0;
		new Logger(
			() => `c${++n}`,
			() => ({ n }),
			manager,
		).Info('a');
		const fail = (): never => {
			throw new Error('boom');
		};
		new Logger(fail, fail, manager).Info('b');
		expect(memory.GetLogs().map((log) => [log.entry.context, log.entry.metadata])).toEqual([
			[['c1'], { n: 1 }],
			[[], {}],
		]);
		expect(lines).toEqual(['[Logger] context callback error suppressed: boom', '[Logger] metadata callback error suppressed: boom']);
	});

	it('bounds a callback that logs', () => {
		diagnostics();
		const { manager, memory } = setup();
		const logger: Logger = new Logger(
			() => {
				logger.Info('inner');
				return 'c';
			},
			{},
			manager,
		);
		logger.Info('outer');
		expect(memory.GetEntryCount()).toBe(8);
	});

	it('never throws from a logging call', () => {
		const lines = diagnostics();
		const { manager, memory } = setup();
		const logger = new Logger([], {}, manager);
		const message = {
			toString(): never {
				throw new Error('boom');
			},
		} as unknown as string;
		expect(() => logger.Info(message)).not.toThrow();
		expect(() => logger.Post(null as never)).not.toThrow();
		expect(() => manager.Post(null as never)).not.toThrow();
		expect(memory.GetEntryCount()).toBe(0);
		expect(lines[0]).toBe('[Logger] Info() logging error suppressed: boom');
	});

	it('merges its context and metadata into a posted entry', () => {
		const { manager, memory } = setup();
		const posted = entry({ context: ['call'], metadata: { b: 2 } });
		new Logger('own', { a: 1, b: 1 }, manager).Post(posted);
		expect(memory.GetLogs()[0]?.entry).toEqual(entry({ context: ['own', 'call'], metadata: { a: 1, b: 2 } }));
		expect(posted.context).toEqual(['call']);
	});

	it('returns copies and replaces or merges metadata', () => {
		const logger = new Logger(['a'], { a: 1 });
		logger.GetContext().push('b');
		expect(logger.GetContext()).toEqual(['a']);
		logger.SetContext('z');
		expect(logger.GetContext()).toEqual(['z']);
		logger.MergeMetadata({ b: 2 });
		logger.GetMetadata()['c'] = 3;
		expect(logger.GetMetadata()).toEqual({ a: 1, b: 2 });
		logger.SetMetadata({ d: 4 });
		expect(logger.GetMetadata()).toEqual({ d: 4 });
		logger.SetContext(() => 'x');
		logger.SetMetadata(() => ({}));
		expect(logger.GetContext()).toEqual([]);
		expect(logger.GetMetadata()).toEqual({});
	});

	it('refuses to merge a callback and changes nothing', () => {
		const error = expect.objectContaining({ code: 'INVALID_METADATA_MERGE' }) as Error;
		const fixed = new Logger([], { a: 1 });
		expect(() => fixed.MergeMetadata(() => ({}))).toThrow(error);
		expect(fixed.GetMetadata()).toEqual({ a: 1 });
		const dynamic = new Logger([], () => ({ a: 1 }));
		expect(() => dynamic.MergeMetadata({ b: 2 })).toThrow(LoggerError);
	});
});
