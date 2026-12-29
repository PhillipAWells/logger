import { describe, expect, it } from 'vitest';

import type { ILogEntry } from '../src/entry.js';
import { LogLevels } from '../src/levels.js';
import { Logger } from '../src/logger.js';
import { LogManager } from '../src/manager.js';
import { LogTransport } from '../src/transport.js';
import { MemoryTransport } from '../src/transports/memory.js';
import { diagnostics, entry, vectors } from './helpers.js';

interface ILayer {
	context: string[];
	metadata: Record<string, unknown>;
}

class Custom extends LogTransport {
	constructor(
		private readonly _deliver: (e: ILogEntry) => void | Promise<void>,
		private readonly _flush?: () => Promise<void>,
	) {
		super();
	}

	public OnPosted(e: ILogEntry): void | Promise<void> {
		return this._deliver(e);
	}

	public override Flush(): Promise<void> {
		return this._flush ? this._flush() : super.Flush();
	}
}

function setup(): { manager: LogManager; memory: MemoryTransport } {
	const manager = new LogManager();
	const memory = new MemoryTransport();
	manager.RegisterTransport(memory);
	return { manager, memory };
}

const messages = (memory: MemoryTransport): string[] => memory.GetLogs().map((log) => log.entry.message);

describe('LogManager', () => {
	it.each(vectors<{ name: string; manager: ILayer; logger: ILayer; call: ILayer; expected: ILayer }[]>('merge'))(
		'merges: $name',
		(vector) => {
			const { manager, memory } = setup();
			manager.SetContext(vector.manager.context);
			manager.SetMetadata(vector.manager.metadata);
			new Logger(vector.logger.context, vector.logger.metadata, manager).Info('m', vector.call.metadata, {
				context: vector.call.context,
			});
			const [log] = memory.GetLogs();
			expect(log?.entry.context).toEqual(vector.expected.context);
			expect(JSON.stringify(log?.entry.metadata)).toBe(JSON.stringify(vector.expected.metadata));
		},
	);

	it('does not modify a posted entry', () => {
		const { manager, memory } = setup();
		manager.SetContext('app');
		manager.SetMetadata(() => ({ a: 1 }));
		const posted = entry({ context: ['c'], metadata: { b: 2 } });
		manager.Post(posted);
		expect(posted).toEqual(entry({ context: ['c'], metadata: { b: 2 } }));
		expect(memory.GetLogs()[0]?.entry).toEqual(entry({ context: ['app', 'c'], metadata: { a: 1, b: 2 } }));
	});

	it('gates by minimum level and never dispatches SILENT', () => {
		const { manager, memory } = setup();
		manager.SetMinLevel(LogLevels.WARN);
		expect(manager.GetMinLevel()).toBe(LogLevels.WARN);
		for (const level of Object.values(LogLevels)) manager.Post(entry({ level, message: level }));
		expect(messages(memory)).toEqual(['warn', 'error', 'fatal']);
		expect(manager.IsEnabled(LogLevels.INFO)).toBe(false);
		manager.SetMinLevel(LogLevels.SILENT);
		expect(manager.IsEnabled(LogLevels.FATAL)).toBe(false);
		expect(() => manager.SetMinLevel('x' as LogLevels)).toThrow();
	});

	it('warns once without transports and re-arms when the last one is removed', () => {
		const lines = diagnostics();
		const manager = new LogManager();
		let calls = 0;
		manager.SetMetadata(() => ({ calls: ++calls }));
		manager.Post(entry());
		manager.Post(entry());
		expect(lines).toHaveLength(1);
		const memory = new MemoryTransport();
		manager.RegisterTransport(memory);
		manager.UnregisterTransport(memory);
		manager.Post(entry());
		expect(lines).toHaveLength(2);
		expect(calls).toBe(0);
		expect(manager.Stats().droppedNoTransport).toBe(3);
	});

	it('registers an instance once and finds it by name', () => {
		const manager = new LogManager();
		const [a, b, c] = [new MemoryTransport(), new MemoryTransport(), new MemoryTransport()];
		manager.RegisterTransport(a, 'x');
		manager.RegisterTransport(a, 'y');
		manager.RegisterTransport(b, '');
		manager.RegisterTransport(c, 'x');
		expect(manager.GetTransports()).toEqual([a, b, c]);
		expect(manager.GetTransports('x')).toEqual([a, c]);
		expect(manager.GetTransport('x')).toBe(a);
		expect(manager.GetTransport('y')).toBeUndefined();
		expect(manager.GetTransport('')).toBeUndefined();
		expect(manager.GetTransports('')).toEqual([]);
		manager.UnregisterTransport(new MemoryTransport());
		expect(manager.Stats().transports).toBe(3);
	});

	it('contains failing filters, transports and rejections', async () => {
		const lines = diagnostics();
		const { manager, memory } = setup();
		const thrower = new Custom(() => {
			throw new Error('sync');
		});
		const rejecter = new Custom(
			() => Promise.reject(new Error('async')),
			() => Promise.reject(new Error('flush')),
		);
		const filtered = new MemoryTransport({
			filters: [
				() => {
					throw new Error('filter');
				},
			],
		});
		const last = new MemoryTransport();
		for (const transport of [thrower, rejecter, filtered, last]) manager.RegisterTransport(transport);
		manager.Post(entry());
		await expect(manager.Flush()).resolves.toBeUndefined();
		expect(messages(memory)).toEqual(['m']);
		expect(messages(last)).toEqual(['m']);
		expect(manager.Stats().transportFailures).toBe(4);
		expect(lines).toContain('[LogManager] transport error suppressed: async');
		expect(lines).toContain('[LogManager] transport Flush() error suppressed: flush');
	});

	it('waits for asynchronous deliveries in Flush', async () => {
		const manager = new LogManager();
		let done = false;
		manager.RegisterTransport(new Custom(() => new Promise<void>((resolve) => setTimeout(resolve, 10)).then(() => void (done = true))));
		manager.Post(entry());
		await manager.Flush();
		expect(done).toBe(true);
	});

	it('cuts recursive posting at 8 levels', () => {
		const lines = diagnostics();
		const manager = new LogManager();
		let delivered = 0;
		manager.RegisterTransport(
			new Custom((e) => {
				delivered += 1;
				manager.Post(e);
			}),
		);
		manager.Post(entry());
		expect(delivered).toBe(8);
		expect(manager.Stats().droppedNested).toBe(1);
		expect(lines).toHaveLength(1);
		manager.Post(entry());
		expect(delivered).toBe(16);
	});

	it('counts posts per level and resets', () => {
		const { manager } = setup();
		manager.SetContext('a');
		manager.SetMetadata({ a: 1 });
		manager.Post(entry());
		manager.Post(entry({ level: LogLevels.ERROR }));
		expect(manager.Stats().posted).toMatchObject({ info: 1, error: 1, silent: 0 });
		manager.Reset();
		expect(manager.Stats()).toEqual({
			posted: { verbose: 0, debug: 0, info: 0, warn: 0, error: 0, fatal: 0, silent: 0 },
			droppedNoTransport: 0,
			droppedNested: 0,
			transportFailures: 0,
			transports: 0,
		});
		expect(manager.GetContext()).toEqual([]);
		expect(manager.GetMetadata()).toEqual({});
	});

	it('returns copies', () => {
		const manager = new LogManager();
		const metadata = { a: { b: 1 } };
		manager.SetContext(['x']);
		manager.SetMetadata(metadata);
		metadata.a.b = 2;
		manager.GetContext().push('y');
		(manager.GetMetadata()['a'] as { b: number }).b = 3;
		expect(manager.GetContext()).toEqual(['x']);
		expect(manager.GetMetadata()).toEqual({ a: { b: 1 } });
	});

	it('creates the global instance once', () => {
		expect(LogManager.Global).toBe(LogManager.Global);
		expect(LogManager.Global).toBeInstanceOf(LogManager);
	});
});
