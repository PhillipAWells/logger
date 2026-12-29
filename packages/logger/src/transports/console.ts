import { Report } from '../diagnostics.js';
import type { ILogEntry } from '../entry.js';
import { TextLogFormatter, type LogFormatter } from '../formatters.js';
import { LogLevels } from '../levels.js';
import { LogTransport, type ILogTransportOptions } from '../transport.js';

export interface IConsoleTransportOptions extends ILogTransportOptions {
	formatter?: LogFormatter;
}

/** Writes to `console.log`, `console.warn` or `console.error` by level. */
export class ConsoleTransport extends LogTransport {
	private readonly _formatter: LogFormatter;

	constructor(options: IConsoleTransportOptions = {}) {
		super(options);
		this._formatter = options.formatter ?? new TextLogFormatter();
	}

	public get Formatter(): LogFormatter {
		return this._formatter;
	}

	public OnPosted(entry: ILogEntry): void {
		if (entry.level === LogLevels.SILENT) return;
		try {
			// Exactly one argument, so that no format specifier is processed.
			const line = this._formatter.Format(entry);
			if (entry.level === LogLevels.ERROR || entry.level === LogLevels.FATAL) console.error(line);
			else if (entry.level === LogLevels.WARN) console.warn(line);
			else console.log(line);
		} catch (error) {
			Report('[ConsoleTransport] OnPosted() error suppressed', error);
		}
	}
}
