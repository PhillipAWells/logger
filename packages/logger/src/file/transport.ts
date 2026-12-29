import { constants } from 'node:fs';
import { lstat, mkdir, open, type FileHandle } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';

import { Report } from '../diagnostics.js';
import type { ILogEntry } from '../entry.js';
import { JSONLogFormatter, type LogFormatter } from '../formatters.js';
import { LogTransport } from '../transport.js';
import { ResolveFileOptions, type IFileTransportOptions, type TResolvedRotation } from './options.js';
import { RotateFiles } from './rotation.js';

const FILE_MODE = 0o600;
const DIRECTORY_MODE = 0o700;

function utcDay(date: Date): string {
	return date.toISOString().slice(0, 10);
}

/**
 * Appends one line per entry to a file, with rotation. Register it with a `LogManager`; await
 * `Flush()` or `Close()` before the process exits. Use one process per log file.
 */
export class FileTransport extends LogTransport {
	private readonly _path: string;

	private readonly _formatter: LogFormatter;

	private readonly _rotation: TResolvedRotation | false;

	private readonly _maxQueuedBytes: number;

	private readonly _onError: IFileTransportOptions['onError'];

	private readonly _ready: Promise<void>;

	// Every file operation is chained here, so writes and rotations stay ordered.
	private _queue: Promise<void>;

	private _queuedBytes = 0;

	private _handle: FileHandle | undefined;

	private _size = 0;

	private _day = utcDay(new Date());

	private _failed = false;

	private _dropped = 0;

	private _queueFullReported = false;

	private _closing: Promise<void> | undefined;

	constructor(options: IFileTransportOptions) {
		const resolved = ResolveFileOptions(options);
		super(options);
		this._path = resolve(options.filePath);
		this._formatter = options.formatter ?? new JSONLogFormatter();
		this._rotation = resolved.rotation;
		this._maxQueuedBytes = resolved.maxQueuedBytes;
		this._onError = options.onError;
		this._ready = mkdir(dirname(this._path), { recursive: true, mode: DIRECTORY_MODE }).then(() => this._Open());
		this._queue = this._ready.catch((error: unknown) => {
			this._failed = true;
			this._Fail(error);
		});
	}

	public get Formatter(): LogFormatter {
		return this._formatter;
	}

	/** Entries lost to a failed file or a full queue. */
	public get DroppedCount(): number {
		return this._dropped;
	}

	/** Resolves once the file is open; rejects if it cannot be used. */
	public Ready(): Promise<void> {
		return this._ready;
	}

	public OnPosted(entry: ILogEntry): void | Promise<void> {
		if (this._closing) return;
		if (this._failed) {
			this._dropped += 1;
			return;
		}
		let line: Buffer;
		try {
			line = Buffer.from(`${this._formatter.Format(entry)}\n`, 'utf8');
		} catch (error) {
			this._dropped += 1;
			this._Fail(error);
			return;
		}
		if (this._queuedBytes + line.length > this._maxQueuedBytes) {
			this._dropped += 1;
			if (!this._queueFullReported) {
				this._queueFullReported = true;
				this._Fail(new Error('write queue is full; dropping log entries'));
			}
			return;
		}
		this._queuedBytes += line.length;
		this._queue = this._queue.then(async () => {
			try {
				await this._Write(line);
			} catch (error) {
				this._dropped += 1;
				this._Fail(error);
			} finally {
				this._queuedBytes -= line.length;
			}
		});
		return this._queue;
	}

	/** Resolves when everything queued so far is written. */
	public override Flush(): Promise<void> {
		return this._queue;
	}

	/** Writes what is queued and closes the file. Later entries are ignored. */
	public Close(): Promise<void> {
		this._closing ??= this._queue.then(async () => {
			try {
				await this._CloseHandle();
			} catch (error) {
				this._Fail(error);
			}
		});
		return this._closing;
	}

	private async _Open(): Promise<void> {
		const existing = await lstat(this._path).catch((error: NodeJS.ErrnoException) => {
			if (error.code === 'ENOENT') return undefined;
			throw error;
		});
		if (existing && !existing.isFile()) throw new Error('the log path is a symbolic link or not a regular file');

		const { O_APPEND, O_CREAT, O_WRONLY, O_NOFOLLOW, O_NONBLOCK } = constants;
		// O_NONBLOCK keeps a FIFO swapped in after the check from blocking the open.
		const handle = await open(this._path, O_APPEND | O_CREAT | O_WRONLY | (O_NOFOLLOW ?? 0) | (O_NONBLOCK ?? 0), FILE_MODE);
		try {
			const stats = await handle.stat();
			if (!stats.isFile()) throw new Error('the log path is not a regular file');
			await handle.chmod(FILE_MODE);
			this._size = stats.size;
			this._day = utcDay(stats.size > 0 ? stats.mtime : new Date());
		} catch (error) {
			await handle.close();
			throw error;
		}
		this._handle = handle;
	}

	private async _CloseHandle(): Promise<void> {
		const handle = this._handle;
		this._handle = undefined;
		await handle?.close();
	}

	private async _Write(line: Buffer): Promise<void> {
		if (this._failed) {
			this._dropped += 1;
			return;
		}
		if (!this._handle) await this._Open();
		const today = utcDay(new Date());
		const rotation = this._rotation;
		if (rotation && this._size > 0 && ((rotation.daily && today !== this._day) || this._size + line.length > rotation.maxFileSize)) {
			try {
				await this._CloseHandle();
				await RotateFiles(this._path, rotation);
			} catch (error) {
				this._Fail(error);
			}
			await this._Open();
		}
		await this._handle?.appendFile(line);
		this._size += line.length;
		this._day = today;
	}

	private _Fail(error: unknown): void {
		const failure = error instanceof Error ? error : new Error(String(error));
		if (!this._onError) {
			Report('[FileTransport] error suppressed', failure);
			return;
		}
		const contain = (thrown: unknown): void => Report('[FileTransport] onError error suppressed', thrown);
		try {
			const result = this._onError(failure);
			if (result instanceof Promise) result.catch(contain);
		} catch (thrown) {
			contain(thrown);
		}
	}
}
