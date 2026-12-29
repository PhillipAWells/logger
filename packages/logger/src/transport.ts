import type { ILogEntry } from './entry.js';

export type LogEntryPredicate = (entry: ILogEntry) => boolean;

export interface ILogTransportOptions {
	/** An entry reaches the transport only when every filter returns true. */
	filters?: readonly LogEntryPredicate[];
}

/** Base class of every output destination. Register instances with a `LogManager`. */
export abstract class LogTransport {
	private _filters: readonly LogEntryPredicate[];

	constructor(options: ILogTransportOptions = {}) {
		this._filters = [...(options.filters ?? [])];
	}

	/** A copy of the filters. */
	public get filters(): LogEntryPredicate[] {
		return [...this._filters];
	}

	public SetFilters(filters: readonly LogEntryPredicate[]): void {
		this._filters = [...filters];
	}

	/** Applies the filters in order, then calls `OnPosted` and returns its result. */
	public OnLogPosted(entry: ILogEntry): void | Promise<void> {
		for (const filter of this._filters) {
			if (!filter(entry)) return;
		}
		return this.OnPosted(entry);
	}

	/** Writes one entry. A returned promise is awaited by `LogManager.Flush()`. */
	public abstract OnPosted(entry: ILogEntry): void | Promise<void>;

	public Flush(): Promise<void> {
		return Promise.resolve();
	}
}
