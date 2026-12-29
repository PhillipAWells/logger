import { Report } from './diagnostics.js';
import type { ILogEntry } from './entry.js';
import { LoggerError } from './errors.js';
import { LogLevels } from './levels.js';
import { ADMIT, DISPATCH, LogManager, NESTED, ResolveMetadata, StoreMetadata, ToContext, type TLoggerMetadataValue } from './manager.js';
import { MergeRecords, NormalizeMetadata } from './metadata.js';

/** Context labels, or a callback evaluated on every log call. */
export type TLoggerContextValue = string | readonly string[] | (() => string | readonly string[] | undefined);

/** Per-call options of the level methods. */
export interface ILogOptions {
	context?: string | readonly string[];
}

type TContextStore = string[] | (() => string | readonly string[] | undefined);

function storeContext(context: TLoggerContextValue): TContextStore {
	return typeof context === 'function' ? context : ToContext(context);
}

/** Posts entries carrying its own context and metadata. Logging calls never throw. */
export class Logger {
	private _context: TContextStore;

	private _metadata: TLoggerMetadataValue;

	private readonly _manager: LogManager | undefined;

	/** Without a `manager` the logger posts to `LogManager.Global`. */
	constructor(context: TLoggerContextValue = [], metadata: TLoggerMetadataValue = {}, manager?: LogManager) {
		this._context = storeContext(context);
		this._metadata = StoreMetadata(metadata);
		this._manager = manager;
	}

	public SetContext(context: TLoggerContextValue): void {
		this._context = storeContext(context);
	}

	/** A copy of the static context; empty when it is a callback. */
	public GetContext(): string[] {
		return typeof this._context === 'function' ? [] : [...this._context];
	}

	public SetMetadata(metadata: TLoggerMetadataValue): void {
		this._metadata = StoreMetadata(metadata);
	}

	/** Shallow merge into the static metadata; incoming keys win. Throws if either side is a callback. */
	public MergeMetadata(metadata: TLoggerMetadataValue): void {
		if (typeof this._metadata === 'function' || typeof metadata === 'function') {
			throw new LoggerError('metadata callbacks cannot be merged', 'INVALID_METADATA_MERGE');
		}
		this._metadata = MergeRecords(this._metadata, NormalizeMetadata(metadata));
	}

	/** A copy of the static metadata; empty when it is a callback. */
	public GetMetadata(): Record<string, unknown> {
		return typeof this._metadata === 'function' ? {} : NormalizeMetadata(this._metadata);
	}

	public Verbose(message: string, metadata?: unknown, options?: ILogOptions): void {
		this._Log('Verbose', LogLevels.VERBOSE, message, metadata, options);
	}

	public Debug(message: string, metadata?: unknown, options?: ILogOptions): void {
		this._Log('Debug', LogLevels.DEBUG, message, metadata, options);
	}

	public Info(message: string, metadata?: unknown, options?: ILogOptions): void {
		this._Log('Info', LogLevels.INFO, message, metadata, options);
	}

	public Warn(message: string, metadata?: unknown, options?: ILogOptions): void {
		this._Log('Warn', LogLevels.WARN, message, metadata, options);
	}

	public Error(message: string, metadata?: unknown, options?: ILogOptions): void {
		this._Log('Error', LogLevels.ERROR, message, metadata, options);
	}

	public Fatal(message: string, metadata?: unknown, options?: ILogOptions): void {
		this._Log('Fatal', LogLevels.FATAL, message, metadata, options);
	}

	/** Posts a caller-built entry with the logger's context and metadata merged into it. */
	public Post(entry: ILogEntry): void {
		try {
			this._Emit(entry.level, () => ({
				timestamp: entry.timestamp,
				message: entry.message,
				context: ToContext(entry.context),
				metadata: entry.metadata,
			}));
		} catch (error) {
			Report('[Logger] Post() logging error suppressed', error);
		}
	}

	private _Log(method: string, level: LogLevels, message: string, metadata: unknown, options: ILogOptions | undefined): void {
		try {
			this._Emit(level, () => ({ timestamp: new Date(), message, context: ToContext(options?.context), metadata }));
		} catch (error) {
			Report(`[Logger] ${method}() logging error suppressed`, error);
		}
	}

	private _Emit(level: LogLevels, build: () => { timestamp: Date; message: string; context: string[]; metadata: unknown }): void {
		const manager = this._manager ?? LogManager.Global;
		if (!manager[ADMIT](level)) return;
		manager[NESTED](() => {
			const own = this._ResolveContext();
			const inherited = ResolveMetadata(this._metadata, '[Logger]');
			const { timestamp, message, context, metadata } = build();
			manager[DISPATCH]({
				timestamp,
				level,
				message,
				context: [...own, ...context],
				metadata: MergeRecords(inherited, NormalizeMetadata(metadata)),
			});
		});
	}

	private _ResolveContext(): string[] {
		if (typeof this._context !== 'function') return this._context;
		try {
			return ToContext(this._context());
		} catch (error) {
			Report('[Logger] context callback error suppressed', error);
			return [];
		}
	}
}
