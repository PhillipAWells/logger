import { Report } from '../diagnostics.js';
import type { ILogEntry } from '../entry.js';
import { LoggerError } from '../errors.js';
import { TextLogFormatter, type LogFormatter } from '../formatters.js';
import { LogTransport, type ILogTransportOptions } from '../transport.js';

/** Anything with a `write` method, such as `process.stderr`. */
export interface IWritableStream {
	write(chunk: string): unknown;
}

export interface IStreamTransportOptions extends ILogTransportOptions {
	formatter?: LogFormatter;
	stream: IWritableStream;
}

/** Writes one line per entry to a stream. The caller handles the stream's own error events. */
export class StreamTransport extends LogTransport {
	private readonly _formatter: LogFormatter;

	private readonly _stream: IWritableStream;

	constructor(options: IStreamTransportOptions) {
		super(options);
		if (typeof options?.stream?.write !== 'function') {
			throw new LoggerError('StreamTransport needs a stream with a write method', 'INVALID_OPTIONS');
		}
		this._stream = options.stream;
		this._formatter = options.formatter ?? new TextLogFormatter();
	}

	public get Formatter(): LogFormatter {
		return this._formatter;
	}

	public OnPosted(entry: ILogEntry): void | Promise<void> {
		try {
			const result = this._stream.write(`${this._formatter.Format(entry)}\n`);
			// An asynchronous writer returns a promise; the manager contains its rejection.
			if (result instanceof Promise) return result.then(() => undefined);
		} catch (error) {
			Report('[StreamTransport] OnPosted() error suppressed', error);
		}
	}
}
