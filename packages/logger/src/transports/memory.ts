import { Report } from '../diagnostics.js';
import type { ILogEntry } from '../entry.js';
import { LoggerError } from '../errors.js';
import { TextLogFormatter, type LogFormatter } from '../formatters.js';
import { LogTransport, type ILogTransportOptions } from '../transport.js';

const DEFAULT_MAX_ENTRIES = 10_000;
const MAX_ENTRIES_LIMIT = 1_000_000;

export interface IMemoryTransportOptions extends ILogTransportOptions {
	formatter?: LogFormatter;
	/** Entries kept, 1 to 1,000,000. Default 10,000. */
	maxEntries?: number;
}

export interface IMemoryLogEntry {
	readonly entry: ILogEntry;
	readonly formatted: string;
}

/** Keeps the latest entries in a ring buffer. */
export class MemoryTransport extends LogTransport {
	private readonly _formatter: LogFormatter;

	private readonly _maxEntries: number;

	private _entries: IMemoryLogEntry[] = [];

	// Index of the oldest entry once the buffer is full.
	private _oldest = 0;

	constructor(options: IMemoryTransportOptions = {}) {
		super(options);
		const maxEntries = options.maxEntries ?? DEFAULT_MAX_ENTRIES;
		if (!Number.isInteger(maxEntries) || maxEntries < 1 || maxEntries > MAX_ENTRIES_LIMIT) {
			throw new LoggerError(`maxEntries must be between 1 and ${MAX_ENTRIES_LIMIT}, got ${String(maxEntries)}`, 'INVALID_MAX_ENTRIES');
		}
		this._maxEntries = maxEntries;
		this._formatter = options.formatter ?? new TextLogFormatter();
	}

	public get Formatter(): LogFormatter {
		return this._formatter;
	}

	public OnPosted(entry: ILogEntry): void {
		let formatted: string;
		try {
			formatted = this._formatter.Format(entry);
		} catch (error) {
			Report('[MemoryTransport] formatter error suppressed', error);
			return;
		}
		if (this._entries.length < this._maxEntries) {
			this._entries.push({ entry, formatted });
			return;
		}
		this._entries[this._oldest] = { entry, formatted };
		this._oldest = (this._oldest + 1) % this._maxEntries;
	}

	/** A new array of the kept entries, oldest first. */
	public GetLogs(): IMemoryLogEntry[] {
		return [...this._entries.slice(this._oldest), ...this._entries.slice(0, this._oldest)];
	}

	public GetEntryCount(): number {
		return this._entries.length;
	}

	public Clear(): void {
		this._entries = [];
		this._oldest = 0;
	}
}
