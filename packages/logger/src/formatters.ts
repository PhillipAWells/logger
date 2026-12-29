import type { ILogEntry } from './entry.js';
import { LogLevels } from './levels.js';
import { NormalizeMetadata, SetOwn } from './metadata.js';
import { SanitizeControlChars } from './sanitize.js';

export interface ITextLogFormatterOptions {
	/** Wrap the level label in ANSI color codes. Default false. */
	useColor?: boolean;
	/** Append the metadata. Default true. */
	includeMetadata?: boolean;
}

export interface IJSONLogFormatterOptions {
	/** Include the `metadata` key. Default true. */
	includeMetadata?: boolean;
}

/** Turns an entry into a string. */
export abstract class LogFormatter {
	public abstract Format(entry: ILogEntry): string;
}

const COLORS: Readonly<Partial<Record<LogLevels, number>>> = {
	[LogLevels.VERBOSE]: 36,
	[LogLevels.DEBUG]: 36,
	[LogLevels.INFO]: 32,
	[LogLevels.WARN]: 33,
	[LogLevels.ERROR]: 31,
	[LogLevels.FATAL]: 35,
};

// Escapes every string of an already normalized value, keys included.
function escapeValue(value: unknown): unknown {
	if (typeof value === 'string') return SanitizeControlChars(value);
	if (Array.isArray(value)) return value.map(escapeValue);
	if (typeof value !== 'object' || value === null) return value;
	const escaped: Record<string, unknown> = {};
	const nextSuffix = new Map<string, number>();
	for (const [key, item] of Object.entries(value)) {
		const base = SanitizeControlChars(key);
		let unique = base;
		let suffix = nextSuffix.get(base) ?? 2;
		while (Object.hasOwn(escaped, unique)) unique = `${base}#${suffix++}`;
		nextSuffix.set(base, suffix);
		SetOwn(escaped, unique, escapeValue(item));
	}
	return escaped;
}

function safeMetadata(entry: ILogEntry): Record<string, unknown> {
	return escapeValue(NormalizeMetadata(entry.metadata)) as Record<string, unknown>;
}

function timestampText(timestamp: Date): string {
	try {
		return timestamp.toISOString();
	} catch {
		return 'Invalid Date';
	}
}

/** One human readable line: `[time] [LEVEL] [a::b] message {metadata}`. Not meant to be parsed. */
export class TextLogFormatter extends LogFormatter {
	private readonly _useColor: boolean;

	private readonly _includeMetadata: boolean;

	constructor(options: ITextLogFormatterOptions = {}) {
		super();
		this._useColor = options.useColor ?? false;
		this._includeMetadata = options.includeMetadata ?? true;
	}

	public Format(entry: ILogEntry): string {
		let label = SanitizeControlChars(String(entry.level).toUpperCase());
		const color = COLORS[entry.level];
		if (this._useColor && color !== undefined) label = `\u001b[${color}m${label}\u001b[0m`;

		let line = `[${timestampText(entry.timestamp)}] [${label}]`;
		const context = entry.context.map((segment) => SanitizeControlChars(String(segment)).replaceAll('[', '\\x5b').replaceAll(']', '\\x5d'));
		if (context.length > 0) line += ` [${context.join('::')}]`;

		let message = SanitizeControlChars(String(entry.message));
		// Without a context field a leading `[` would read as one.
		if (context.length === 0 && message.startsWith('[')) message = `\\x5b${message.slice(1)}`;
		line += ` ${message}`;

		if (this._includeMetadata) {
			const metadata = safeMetadata(entry);
			if (Object.keys(metadata).length > 0) line += ` ${JSON.stringify(metadata)}`;
		}
		return line;
	}
}

/** One line of JSON with the keys `timestamp`, `level`, `context`, `message`, `metadata`. */
export class JSONLogFormatter extends LogFormatter {
	private readonly _includeMetadata: boolean;

	constructor(options: IJSONLogFormatterOptions = {}) {
		super();
		this._includeMetadata = options.includeMetadata ?? true;
	}

	public Format(entry: ILogEntry): string {
		return JSON.stringify({
			timestamp: timestampText(entry.timestamp),
			level: SanitizeControlChars(String(entry.level)),
			context: entry.context.map((segment) => SanitizeControlChars(String(segment))),
			message: SanitizeControlChars(String(entry.message)),
			...(this._includeMetadata ? { metadata: safeMetadata(entry) } : {}),
		});
	}
}
