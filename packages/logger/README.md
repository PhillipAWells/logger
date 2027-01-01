# @pawells/logger

Structured logging with pluggable transports for Node and the browser.

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](./LICENSE)
[![Sponsor](https://img.shields.io/github/sponsors/PhillipAWells)](https://github.com/sponsors/PhillipAWells)

There is no stable release of 5.0.0 yet, only dev builds.

> **This package does not redact secrets.** Passwords, tokens and personal data that you log are written in clear. Remove them before logging.

## Installation

Install the dev build. Without `@dev` you get an empty placeholder until the first release.

```bash
yarn add @pawells/logger@dev
```

The package is ESM only, has no runtime dependencies and supports Node.js 22 and later and current browsers.

## Usage

### Node

```ts
import { JSONLogFormatter, LogLevels, LogManager, Logger, StreamTransport } from '@pawells/logger';

const manager = LogManager.Global;
manager.SetMinLevel(LogLevels.INFO);
manager.SetMetadata({ service: 'billing' });
manager.RegisterTransport(new StreamTransport({ stream: process.stderr, formatter: new JSONLogFormatter() }), 'stderr');

const logger = new Logger('api');
logger.Info('server started', { port: 8080 });
logger.Error('request failed', new Error('timeout'), { context: 'checkout' });
```

### React and browsers

Register once, outside components. With hot module replacement, unregister on dispose so that entries are not written twice.

```ts
import { ConsoleTransport, LogManager, Logger } from '@pawells/logger';

const transport = new ConsoleTransport();
LogManager.Global.RegisterTransport(transport);

// Vite; other bundlers have an equivalent.
import.meta.hot?.dispose(() => LogManager.Global.UnregisterTransport(transport));

export const logger = new Logger('web');
```

### Files (Node only)

```ts
import { LogManager, Logger } from '@pawells/logger';
import { FileTransport } from '@pawells/logger/file';

const file = new FileTransport({
	filePath: '/var/log/my-app/app.log',
	rotation: { maxFileSize: 5 * 1024 * 1024, maxArchives: 7, gzip: true, daily: true },
	onError: (error) => console.error(error),
});
await file.Ready();
LogManager.Global.RegisterTransport(file);

new Logger('worker').Info('ready');

// Before the process exits.
await LogManager.Global.Flush();
LogManager.Global.UnregisterTransport(file);
await file.Close();
```

- **Flush before exit.** Entries still queued are lost when the process ends first.
- **One process per log file.** Two writers break rotation.
- **Trusted log directory.** Only the logging user should be able to write to it.

### Your own transport

```ts
import { LogTransport, type ILogEntry } from '@pawells/logger';

class HttpTransport extends LogTransport {
	public async OnPosted(entry: ILogEntry): Promise<void> {
		await fetch('/logs', { method: 'POST', body: JSON.stringify(entry) });
	}
}
```

The [specification](https://github.com/PhillipAWells/logger/blob/main/SPEC.md) lists the whole API.

## Migrating from 4.x

### Imports and packages

- `@pawells/logger-transport-file` is not republished. Import `FileTransport` from `@pawells/logger/file`.
- The package has no dependencies any more: `zod` schemas, `rxjs-events` subscriptions and shared utility classes are gone.

### Logger

| 4.x | 5.0.0 |
| --- | --- |
| `verbose`, `debug`, `info`, `warn`, `error`, `fatal` | `Verbose`, `Debug`, `Info`, `Warn`, `Error`, `Fatal` |
| `info(message, { context, metadata })` | `Info(message, metadata, { context })`. Keys named `context` or `metadata` are now ordinary metadata. |
| `SetMetadata(value, { merge: true })` | `MergeMetadata(value)`; it throws `LoggerError` for callbacks |
| `new Logger(context, metadata)` | The same, with an optional third argument, the `LogManager` |

### Manager

| 4.x | 5.0.0 |
| --- | --- |
| Static `LogManager.Post`, `RegisterTransport`, ... | `LogManager.Global.Post`, `.RegisterTransport`, ... |
| `LogManagerInstance` | `new LogManager()` |
| `LogManager.Context = ...`, `.Metadata = ...` | `SetContext`, `GetContext`, `SetMetadata`, `GetMetadata` |
| `GetTransport<T>(name)`, `GetTransports<T>(name)` | `GetTransport(name)`, `GetTransports(name?)`; narrow the type yourself |
| No minimum level | `SetMinLevel`, `GetMinLevel`, `IsEnabled`, `Stats` |

### Transports

| 4.x | 5.0.0 |
| --- | --- |
| `Options` getter and setter, `ValidateOptions` | Constructor options; `filters` and `SetFilters` |
| `transport.Register(name)` | `manager.RegisterTransport(transport, name)` |
| `OnLogPosted(event)` | `OnLogPosted(entry)` |
| `StreamTransport` wrote to `process.stderr` by default | `stream` is required |
| `MemoryTransport.GetLogs()` returned its own array | Returns a copy; `maxEntries` is at most 1,000,000 |

### File transport

| 4.x | 5.0.0 |
| --- | --- |
| Registered itself | Register it with a manager |
| `filePath` had to be absolute | Resolved to an absolute path |
| `initPromise` | `Ready()` |
| `close()` | `Close()`; it no longer unregisters |
| `onInitError`, `onRotationError` | `onError` |
| `rotation.enabled: false` | `rotation: false` |
| `rotation.gzipArchives`, `rotation.dailyRotation` (local days) | `rotation.gzip`, `rotation.daily` (UTC days) |
| `maxArchives: 0` truncated the file | `maxArchives` is at least 1 |
| `fsModule` argument | Removed |

### Levels, formatters, entries and errors

| 4.x | 5.0.0 |
| --- | --- |
| `LogLevelsToString(level)` | Use `level`; the enum value is the string |
| `LOG_ENTRY_SCHEMA`, `TLogEntry`, log event types | `ILogEntry` |
| A `SILENT` filter passed `SILENT` entries | Passes nothing; `trace`, `warning` and `off` are accepted spellings |
| Context joined with ` > `; colored labels in lower case | Joined with `::`; labels always upper case; more characters are escaped, in JSON too |
| `NormalizeMetadata` | Removed; metadata is normalized when logged |
| `Assert*` and `Validate*` option guards | Removed; constructors throw `LoggerError` |
| `LoggerError` extended `BaseError` | Extends `Error`, with `code`: `INVALID_LOG_LEVEL`, `INVALID_MAX_ENTRIES`, `INVALID_METADATA_MERGE`, `INVALID_OPTIONS` |

## License

[MIT](LICENSE)
