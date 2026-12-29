import type { ILogEntry } from './entry.js';
import { LoggerError } from './errors.js';
import { SanitizeControlChars } from './sanitize.js';
import type { LogEntryPredicate } from './transport.js';

/** Log levels, from least to most severe. `SILENT` as a minimum level suppresses all output. */
export enum LogLevels {
	VERBOSE = 'verbose',
	DEBUG = 'debug',
	INFO = 'info',
	WARN = 'warn',
	ERROR = 'error',
	FATAL = 'fatal',
	SILENT = 'silent',
}

const SPELLINGS: ReadonlyMap<string, LogLevels> = new Map([
	['verbose', LogLevels.VERBOSE],
	['trace', LogLevels.VERBOSE],
	['debug', LogLevels.DEBUG],
	['info', LogLevels.INFO],
	['warn', LogLevels.WARN],
	['warning', LogLevels.WARN],
	['error', LogLevels.ERROR],
	['fatal', LogLevels.FATAL],
	['silent', LogLevels.SILENT],
	['off', LogLevels.SILENT],
]);

const SEVERITY: ReadonlyMap<LogLevels, number> = new Map([
	[LogLevels.VERBOSE, 5],
	[LogLevels.DEBUG, 10],
	[LogLevels.INFO, 20],
	[LogLevels.WARN, 30],
	[LogLevels.ERROR, 40],
	[LogLevels.FATAL, 50],
	[LogLevels.SILENT, Number.POSITIVE_INFINITY],
]);

const MAX_REPORTED_BYTES = 32;
const SURROUNDING_SPACE = /^\p{White_Space}+|\p{White_Space}+$/gu;

// The escaped input of an error message, cut at 32 UTF-8 bytes on a character boundary.
function describeInput(input: string): string {
	const text = SanitizeControlChars(input);
	let bytes = 0;
	let end = 0;
	for (const character of text) {
		const code = character.codePointAt(0) as number;
		bytes += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
		if (bytes > MAX_REPORTED_BYTES) return `${text.slice(0, end)}...[truncated]`;
		end += character.length;
	}
	return text;
}

function invalidLevel(input: unknown): LoggerError {
	return new LoggerError(`invalid log level: ${describeInput(String(input))}`, 'INVALID_LOG_LEVEL');
}

/** Parses a level name, ignoring case and surrounding white space. Accepts `trace`, `warning` and `off`. */
export function LogLevelsFromString(level: string): LogLevels {
	const found = typeof level === 'string' ? SPELLINGS.get(level.toLowerCase().replace(SURROUNDING_SPACE, '')) : undefined;
	if (found === undefined) throw invalidLevel(level);
	return found;
}

/** The numeric severity of a level. */
export function LogLevelToNumber(level: LogLevels): number {
	const severity = SEVERITY.get(level);
	if (severity === undefined) throw invalidLevel(level);
	return severity;
}

/** A filter passing entries at or above `minLevel`. `SILENT` passes nothing. */
export function LogLevelFilter(minLevel: LogLevels): LogEntryPredicate {
	const minimum = LogLevelToNumber(minLevel);
	if (minLevel === LogLevels.SILENT) return () => false;
	return (entry: ILogEntry) => LogLevelToNumber(entry.level) >= minimum;
}
