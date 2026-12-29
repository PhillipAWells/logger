# @pawells/logger specification

Public API and behaviour of the package. See [`packages/logger/README.md`](packages/logger/README.md) for usage.

## Entry points

| Entry point | Runs in | Contents |
| --- | --- | --- |
| `@pawells/logger` | Browsers and Node 22 or later | Everything except file logging. Uses no Node API or type. |
| `@pawells/logger/file` | Node | `FileTransport`, `FileRotationError` and their option types. It has only the `node` export condition, so a browser bundle that imports it fails to build. |

The package is ESM only and has no runtime dependencies.

## API

### Levels

```ts
enum LogLevels { VERBOSE = 'verbose', DEBUG = 'debug', INFO = 'info', WARN = 'warn', ERROR = 'error', FATAL = 'fatal', SILENT = 'silent' }
function LogLevelsFromString(level: string): LogLevels;
function LogLevelToNumber(level: LogLevels): number;   // 5, 10, 20, 30, 40, 50, Infinity
function LogLevelFilter(minLevel: LogLevels): LogEntryPredicate;
```

`LogLevelsFromString` ignores case and surrounding Unicode white space. It accepts each canonical name plus `trace` (verbose), `warning` (warn) and `off` (silent). `LogLevelFilter(SILENT)` passes nothing.

### Entries

```ts
interface ILogEntry {
	readonly timestamp: Date;
	readonly level: LogLevels;
	readonly context: readonly string[];
	readonly message: string;
	readonly metadata: Readonly<Record<string, unknown>>;
}
```

### Logger

```ts
type TLoggerContextValue = string | readonly string[] | (() => string | readonly string[] | undefined);
type TLoggerMetadataValue = Record<string, unknown> | (() => Record<string, unknown> | undefined);
interface ILogOptions { context?: string | readonly string[] }

class Logger {
	constructor(context?: TLoggerContextValue, metadata?: TLoggerMetadataValue, manager?: LogManager);
	SetContext(context: TLoggerContextValue): void;
	GetContext(): string[];
	SetMetadata(metadata: TLoggerMetadataValue): void;
	MergeMetadata(metadata: TLoggerMetadataValue): void;
	GetMetadata(): Record<string, unknown>;
	Verbose|Debug|Info|Warn|Error|Fatal(message: string, metadata?: unknown, options?: ILogOptions): void;
	Post(entry: ILogEntry): void;
}
```

- Without a `manager`, a logger posts to `LogManager.Global`.
- Callbacks run on every admitted log call. A callback that throws is reported and gives empty context or metadata.
- `GetContext` and `GetMetadata` return copies, and an empty value for a callback.
- `MergeMetadata` is a shallow merge in which incoming keys win. It throws `INVALID_METADATA_MERGE`, changing nothing, when the current or incoming value is a callback.
- `metadata` is always metadata: keys named `context` or `metadata` have no special meaning.

### LogManager

```ts
interface ILogStats {
	readonly posted: Readonly<Record<LogLevels, number>>;
	readonly droppedNoTransport: number;
	readonly droppedNested: number;
	readonly transportFailures: number;
	readonly transports: number;
}

class LogManager {
	static get Global(): LogManager;   // created on first use
	SetContext(context: string | readonly string[]): void;
	GetContext(): string[];
	SetMetadata(metadata: TLoggerMetadataValue): void;
	GetMetadata(): Record<string, unknown>;
	SetMinLevel(level: LogLevels): void;   // default VERBOSE
	GetMinLevel(): LogLevels;
	IsEnabled(level: LogLevels): boolean;
	Post(entry: ILogEntry): void;
	RegisterTransport(transport: LogTransport, name?: string): void;
	UnregisterTransport(transport: LogTransport): void;
	GetTransport(name: string): LogTransport | undefined;
	GetTransports(name?: string): LogTransport[];
	Flush(): Promise<void>;
	Stats(): ILogStats;
	Reset(): void;
}
```

- Registration is by instance and idempotent; the first name is kept. An empty name means unnamed.
- `Flush` waits for pending asynchronous deliveries, calls `Flush` on every transport and never rejects.
- `Reset` restores the initial state, counts included.
- Getters return copies.

### Transports

```ts
type LogEntryPredicate = (entry: ILogEntry) => boolean;
interface ILogTransportOptions { filters?: readonly LogEntryPredicate[] }

abstract class LogTransport {
	constructor(options?: ILogTransportOptions);
	get filters(): LogEntryPredicate[];   // a copy
	SetFilters(filters: readonly LogEntryPredicate[]): void;
	OnLogPosted(entry: ILogEntry): void | Promise<void>;   // filters, then OnPosted
	abstract OnPosted(entry: ILogEntry): void | Promise<void>;
	Flush(): Promise<void>;   // resolves by default
}

interface IConsoleTransportOptions extends ILogTransportOptions { formatter?: LogFormatter }
class ConsoleTransport extends LogTransport { get Formatter(): LogFormatter }

interface IMemoryTransportOptions extends ILogTransportOptions { formatter?: LogFormatter; maxEntries?: number }
interface IMemoryLogEntry { readonly entry: ILogEntry; readonly formatted: string }
class MemoryTransport extends LogTransport {
	get Formatter(): LogFormatter;
	GetLogs(): IMemoryLogEntry[];   // a new array, oldest first
	GetEntryCount(): number;
	Clear(): void;
}

interface IWritableStream { write(chunk: string): unknown }
interface IStreamTransportOptions extends ILogTransportOptions { formatter?: LogFormatter; stream: IWritableStream }
class StreamTransport extends LogTransport { get Formatter(): LogFormatter }
```

- Filters are combined with AND, in order, stopping at the first that returns false.
- No transport registers itself. The default formatter of these three is `TextLogFormatter`.
- `ConsoleTransport` calls `console.log` for verbose, debug and info, `console.warn` for warn and `console.error` for error and fatal, with exactly one string. It drops `SILENT`.
- `MemoryTransport` is a ring buffer of `maxEntries` (integer from 1 to 1,000,000, default 10,000; otherwise `INVALID_MAX_ENTRIES`). It bounds the number of entries, not their size.
- `StreamTransport` requires `stream` (otherwise `INVALID_OPTIONS`) and writes the formatted line and `\n` in one call. A returned promise is passed on. The stream's `error` events are the caller's to handle.

### Formatters

```ts
abstract class LogFormatter { abstract Format(entry: ILogEntry): string }
class TextLogFormatter extends LogFormatter { constructor(options?: { useColor?: boolean; includeMetadata?: boolean }) }
class JSONLogFormatter extends LogFormatter { constructor(options?: { includeMetadata?: boolean }) }
function SanitizeControlChars(value: string): string;
```

`useColor` defaults to false and `includeMetadata` to true. Formatter option types are `ITextLogFormatterOptions` and `IJSONLogFormatterOptions`.

### Errors

```ts
class LoggerError extends Error { readonly code: TLoggerErrorCode }
type TLoggerErrorCode = 'INVALID_LOG_LEVEL' | 'INVALID_MAX_ENTRIES' | 'INVALID_METADATA_MERGE' | 'INVALID_OPTIONS';
```

`INVALID_LOG_LEVEL` has the message `invalid log level: <input>`, with the input escaped and cut at 32 UTF-8 bytes on a character boundary, then `...[truncated]`.

### File transport (`@pawells/logger/file`)

```ts
interface IFileRotationOptions {
	maxFileSize?: number;          // default 10 MiB, at least 1024
	maxArchives?: number;          // default 5, 1 to 100
	gzip?: boolean;                // default false
	daily?: boolean;               // default false, UTC days
	maxTotalArchiveSize?: number;  // default 0, no limit
}
interface IFileTransportOptions extends ILogTransportOptions {
	filePath: string;
	formatter?: LogFormatter;                 // default JSONLogFormatter
	rotation?: IFileRotationOptions | false;  // false disables rotation
	maxQueuedBytes?: number;                  // default 8 MiB
	onError?: (error: Error) => void | Promise<void>;
}

class FileTransport extends LogTransport {
	constructor(options: IFileTransportOptions);
	get Formatter(): LogFormatter;
	get DroppedCount(): number;
	Ready(): Promise<void>;
	Flush(): Promise<void>;
	Close(): Promise<void>;
}
class FileRotationError extends Error { readonly code: 'FILE_ROTATION_ERROR' }
```

- Invalid options throw `INVALID_OPTIONS`. `filePath` is made absolute once, at construction.
- `Ready` rejects when the path is a symbolic link, is not a regular file or cannot be opened. Later entries are then dropped and counted, with one report.
- Writes are ordered. An entry that would take the waiting bytes past `maxQueuedBytes` is dropped and counted; this is reported once.
- A file rotates before a write would take it past `maxFileSize`, and, with `daily`, on the first write of a new UTC day, including a file left from an earlier day. An empty file does not rotate.
- Rotation renames the file to a temporary name, shifts `<file>.N` and `<file>.N.gz` up by one, renames the file to `<file>.1`, and only then removes the archives past `maxArchives`. Only archive names of that form are touched. `maxTotalArchiveSize` then removes the oldest first.
- If a rename fails, the earlier ones are undone and no archive is removed. A file that cannot be renamed back, or an interrupted rotation, leaves a file ending in `.rotating` or `.expired`; the library does not read or remove it.
- A rotation failure reaches `onError` as `FileRotationError` with the cause, and writing continues. Without `onError`, failures go to `console.error`. An `onError` that throws is contained.
- `Flush` waits for queued writes. `Close` is idempotent; later entries are ignored. `Close` does not unregister the transport.

Security rules:

- New directories have mode `0700`; every file written, archives included, has mode `0600` (POSIX).
- The log file is opened with `O_NOFOLLOW` where the platform has it.
- Compression writes an exclusively created temporary file and renames it; on failure the uncompressed archive stays.
- A symbolic link at an archive path is replaced or removed, never written through.
- The log directory must be writable only by the logging user. Parent directories are not checked for links.
- Use one process per log file.

## Behaviour

### Entry flow

1. A level method or `Post` checks the minimum level, then that a transport is registered. Otherwise it returns at once: no callback runs and nothing is converted. `SILENT` is never dispatched. The first post that finds no transport warns once; removing the last transport re-arms the warning.
2. Context is the manager's, then the logger's, then the call's.
3. Metadata is a shallow merge of the manager's, logger's and call's: the more specific value wins and a key keeps the position of its first insertion.
4. Transports receive the same entry, in registration order.

Logging calls never throw. A failing callback, filter, formatter, writer or transport, and a rejected delivery, are reported as one line through `console.error` and do not stop other transports. At most 8 posts may be nested on the call stack; deeper ones are dropped. Recursion through asynchronous transports is not bounded.

### Metadata normalization

Metadata is copied once, when it is set or logged, into a record that shares no object with the input:

- `undefined`, `null` and `{}` give empty metadata; arrays and primitives give `{ value }`.
- An `Error`, at any depth, becomes `{ error, name, stack?, cause? }`, before any `toJSON`. `cause` lists at most 16 messages and stops at a repeat.
- `BigInt` and non-finite numbers become strings. Functions, symbols and `undefined` follow JSON rules. `toJSON` is honoured.
- A reference to an enclosing object becomes `"[Circular]"`.
- Objects and arrays at depth 10 (the metadata record is depth 0) are emptied.
- Past 10,000 visited values the rest becomes `"[Truncated]"`, one marker for each container still open.
- A throwing getter or `toJSON` becomes `"[Unserializable]"`.
- A `__proto__` key stays an own property.

### Escaping

`SanitizeControlChars` escapes U+0000-U+001F, U+007F-U+009F, U+00AD, U+0600-U+0605, U+061C, U+06DD, U+070F, U+0890-U+0891, U+08E2, U+180E, U+200B-U+200F, U+2028-U+202E, U+2060-U+2064, U+2066-U+206F, U+FEFF, U+FFF9-U+FFFB, U+110BD, U+110CD, U+13430-U+1343F, U+1BCA0-U+1BCA3, U+1D173-U+1D17A and U+E0000-U+E007F. `\r` becomes `\r`, `\n` becomes `\n`, others below U+0100 become `\xNN`, and the rest `\u{X}`.

Both formatters escape the message, every context segment and every metadata key and string. Keys of one object that become equal once escaped get the suffix `#2`, `#3` and so on.

### Output

- Text: `[2026-01-01T00:00:00.000Z] [LEVEL] [a::b] message {json}`. The context field is omitted when empty, the metadata when empty or excluded. `[` and `]` in context segments become `\x5b` and `\x5d`; without context, a leading `[` of the message becomes `\x5b`. Color wraps only the level label: verbose and debug 36, info 32, warn 33, error 31, fatal 35. The text format is for reading, not parsing.
- JSON: one line with the keys `timestamp`, `level`, `context`, `message` and `metadata`, in that order.
- Output is always one line. An invalid `Date` is written as `Invalid Date`.

### Redaction

The package does **not** redact secrets. Whatever is logged is written as given, apart from the escaping above.

## Shared contract

A Rust port, `pawells-logger`, is planned. Level spellings and errors, escaping, text and JSON output, key order, the collision suffix, the depth cap, merge order, the level gate, the no-transport warning, the nesting limit and never-throwing logging calls are common to both, and are pinned by the vectors in [`testdata/vectors`](testdata/vectors). Change behaviour and vectors together.

Intended differences:

| Area | Rust | TypeScript |
| --- | --- | --- |
| Redaction | Console and stream redact by default | None yet |
| File transport | None | `@pawells/logger/file` |
| Error metadata | `error`, `name`, `cause` | The same plus `stack` |
| Memory per-entry byte cap | 1 MiB | None; the count only is bounded |
| Color | Detected from environment and terminal | `useColor`, default off |
| `tracing` bridge | Optional feature | None |
| Numbers and keys | `1.0` stays `1.0`; insertion order | `1.0` is `1`; integer-like keys sort first |
| Asynchronous transports | Synchronous only | Rejections contained; `Flush` awaits all and never rejects |
