import { Report } from './diagnostics.js';
import type { ILogEntry } from './entry.js';
import { LogLevels, LogLevelToNumber } from './levels.js';
import { MergeRecords, NormalizeMetadata } from './metadata.js';
import type { LogTransport } from './transport.js';

/** Metadata as a static record, or a callback evaluated on every log call. */
export type TLoggerMetadataValue = Record<string, unknown> | (() => Record<string, unknown> | undefined);

/** Delivery counters of a manager. */
export interface ILogStats {
	/** Entries handed to the transports, per level. */
	readonly posted: Readonly<Record<LogLevels, number>>;
	readonly droppedNoTransport: number;
	readonly droppedNested: number;
	readonly transportFailures: number;
	/** Registered transports. */
	readonly transports: number;
}

// Internal entry points shared with `Logger`; not exported from the package.
export const ADMIT: unique symbol = Symbol('admit');
export const NESTED: unique symbol = Symbol('nested');
export const DISPATCH: unique symbol = Symbol('dispatch');

const MAX_NESTED_POSTS = 8;
// Shared by all managers, as the call stack is.
let depth = 0;

function emptyCounts(): Record<LogLevels, number> {
	return { verbose: 0, debug: 0, info: 0, warn: 0, error: 0, fatal: 0, silent: 0 };
}

export function ToContext(context: string | readonly string[] | undefined): string[] {
	if (context === undefined || context === null) return [];
	return (Array.isArray(context) ? context : [context]).map(String);
}

/** Static metadata is copied when it is set; a callback is kept. */
export function StoreMetadata(metadata: TLoggerMetadataValue): TLoggerMetadataValue {
	return typeof metadata === 'function' ? metadata : NormalizeMetadata(metadata);
}

export function ResolveMetadata(metadata: TLoggerMetadataValue, origin: string): Record<string, unknown> {
	if (typeof metadata !== 'function') return NormalizeMetadata(metadata);
	try {
		return NormalizeMetadata(metadata());
	} catch (error) {
		Report(`${origin} metadata callback error suppressed`, error);
		return {};
	}
}

/** Merges application context and metadata into entries and hands them to the registered transports. */
export class LogManager {
	private static _global: LogManager | undefined;

	/** The process-wide instance, created on first use. */
	public static get Global(): LogManager {
		LogManager._global ??= new LogManager();
		return LogManager._global;
	}

	private _context: string[] = [];

	private _metadata: TLoggerMetadataValue = {};

	private _minLevel: LogLevels = LogLevels.VERBOSE;

	// Insertion ordered; the value is the registration name.
	private readonly _transports = new Map<LogTransport, string | undefined>();

	private readonly _pending = new Set<Promise<void>>();

	private _warned = false;

	private _posted = emptyCounts();

	private _droppedNoTransport = 0;

	private _droppedNested = 0;

	private _transportFailures = 0;

	public SetContext(context: string | readonly string[]): void {
		this._context = ToContext(context);
	}

	public GetContext(): string[] {
		return [...this._context];
	}

	public SetMetadata(metadata: TLoggerMetadataValue): void {
		this._metadata = StoreMetadata(metadata);
	}

	/** A copy of the static metadata; empty when it is a callback. */
	public GetMetadata(): Record<string, unknown> {
		return typeof this._metadata === 'function' ? {} : NormalizeMetadata(this._metadata);
	}

	public SetMinLevel(level: LogLevels): void {
		LogLevelToNumber(level);
		this._minLevel = level;
	}

	public GetMinLevel(): LogLevels {
		return this._minLevel;
	}

	/** Whether an entry of this level passes the minimum level. Never true for `SILENT`. */
	public IsEnabled(level: LogLevels): boolean {
		if (level === LogLevels.SILENT || this._minLevel === LogLevels.SILENT) return false;
		try {
			return LogLevelToNumber(level) >= LogLevelToNumber(this._minLevel);
		} catch {
			return false;
		}
	}

	/** Dispatches a caller-built entry. The entry is not modified. Never throws. */
	public Post(entry: ILogEntry): void {
		try {
			if (!this[ADMIT](entry.level)) return;
			this[NESTED](() => this[DISPATCH](entry));
		} catch (error) {
			Report('[LogManager] Post() logging error suppressed', error);
		}
	}

	/** Registers a transport. Registering the same instance again does nothing. */
	public RegisterTransport(transport: LogTransport, name?: string): void {
		if (!this._transports.has(transport)) this._transports.set(transport, name || undefined);
	}

	public UnregisterTransport(transport: LogTransport): void {
		if (this._transports.delete(transport) && this._transports.size === 0) this._warned = false;
	}

	/** The first transport registered under `name`. */
	public GetTransport(name: string): LogTransport | undefined {
		return name ? this.GetTransports(name)[0] : undefined;
	}

	/** All transports, or those registered under `name`, in registration order. */
	public GetTransports(name?: string): LogTransport[] {
		return [...this._transports].filter(([, registered]) => name === undefined || (name !== '' && registered === name)).map(([t]) => t);
	}

	/** Waits for pending deliveries and flushes every transport. Never rejects. */
	public async Flush(): Promise<void> {
		await Promise.all(this._pending);
		await Promise.all(
			[...this._transports.keys()].map(async (transport) => {
				try {
					await transport.Flush();
				} catch (error) {
					this._Failed('[LogManager] transport Flush() error suppressed', error);
				}
			}),
		);
	}

	public Stats(): ILogStats {
		return {
			posted: { ...this._posted },
			droppedNoTransport: this._droppedNoTransport,
			droppedNested: this._droppedNested,
			transportFailures: this._transportFailures,
			transports: this._transports.size,
		};
	}

	/** Restores the initial state: no context, metadata, transports or counts, minimum level `VERBOSE`. */
	public Reset(): void {
		this._context = [];
		this._metadata = {};
		this._minLevel = LogLevels.VERBOSE;
		this._transports.clear();
		this._pending.clear();
		this._warned = false;
		this._posted = emptyCounts();
		this._droppedNoTransport = 0;
		this._droppedNested = 0;
		this._transportFailures = 0;
	}

	/** The level and transport gate, checked before anything is converted. */
	public [ADMIT](level: LogLevels): boolean {
		if (!this.IsEnabled(level)) return false;
		if (this._transports.size > 0) return true;
		this._droppedNoTransport += 1;
		if (!this._warned) {
			this._warned = true;
			Report('[LogManager] Post() called with no transports registered; log entry will be dropped');
		}
		return false;
	}

	/** Runs `post` unless 8 posts are already nested. */
	public [NESTED](post: () => void): void {
		if (depth >= MAX_NESTED_POSTS) {
			this._droppedNested += 1;
			Report(`[LogManager] Post() nested more than ${MAX_NESTED_POSTS} levels deep; log entry dropped`);
			return;
		}
		depth += 1;
		try {
			post();
		} finally {
			depth -= 1;
		}
	}

	/** Merges the manager's context and metadata into an admitted entry and delivers it. */
	public [DISPATCH](entry: ILogEntry): void {
		const merged: ILogEntry = {
			timestamp: new Date(entry.timestamp.getTime()),
			level: entry.level,
			context: [...this._context, ...ToContext(entry.context)],
			message: String(entry.message),
			metadata: MergeRecords(ResolveMetadata(this._metadata, '[LogManager]'), NormalizeMetadata(entry.metadata)),
		};
		this._posted[merged.level] += 1;
		for (const transport of [...this._transports.keys()]) {
			try {
				const result = transport.OnLogPosted(merged);
				if (result && typeof result.then === 'function') this._Track(result);
			} catch (error) {
				this._Failed('[LogManager] transport error suppressed', error);
			}
		}
	}

	private _Track(delivery: PromiseLike<void>): void {
		const tracked: Promise<void> = Promise.resolve(delivery)
			.catch((error: unknown) => this._Failed('[LogManager] transport error suppressed', error))
			.finally(() => this._pending.delete(tracked));
		this._pending.add(tracked);
	}

	private _Failed(message: string, error: unknown): void {
		this._transportFailures += 1;
		Report(message, error);
	}
}
