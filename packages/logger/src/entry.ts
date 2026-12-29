import type { LogLevels } from './levels.js';

/** One log record, as transports and formatters receive it. */
export interface ILogEntry {
	readonly timestamp: Date;
	readonly level: LogLevels;
	readonly context: readonly string[];
	readonly message: string;
	readonly metadata: Readonly<Record<string, unknown>>;
}
