import { LoggerError } from '../errors.js';
import type { LogFormatter } from '../formatters.js';
import type { ILogTransportOptions } from '../transport.js';

export interface IFileRotationOptions {
	/** Rotate before the file would exceed this many bytes. At least 1024, default 10 MiB. */
	maxFileSize?: number;
	/** Archives kept, 1 to 100. Default 5. */
	maxArchives?: number;
	/** Compress archives. Default false. */
	gzip?: boolean;
	/** Also rotate when the UTC day changes. Default false. */
	daily?: boolean;
	/** Total bytes of all archives; the oldest are removed first. 0 (default) means no limit. */
	maxTotalArchiveSize?: number;
}

export interface IFileTransportOptions extends ILogTransportOptions {
	/** Log file, resolved to an absolute path once. Its directory must be trusted. */
	filePath: string;
	/** Default `JSONLogFormatter`. */
	formatter?: LogFormatter;
	/** `false` disables rotation. */
	rotation?: IFileRotationOptions | false;
	/** Bytes waiting to be written before new entries are dropped. Default 8 MiB. */
	maxQueuedBytes?: number;
	/** Receives write, open and rotation failures; without it they go to `console.error`. */
	onError?: (error: Error) => void | Promise<void>;
}

export type TResolvedRotation = Readonly<Required<IFileRotationOptions>>;

export interface IResolvedFileOptions {
	readonly rotation: TResolvedRotation | false;
	readonly maxQueuedBytes: number;
}

function invalid(message: string): LoggerError {
	return new LoggerError(message, 'INVALID_OPTIONS');
}

function integer(name: string, value: unknown, minimum: number, maximum = Number.MAX_SAFE_INTEGER): number {
	if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < minimum || value > maximum) {
		throw invalid(`${name} must be an integer from ${minimum} to ${maximum}`);
	}
	return value;
}

function flag(name: string, value: unknown): boolean {
	if (typeof value !== 'boolean') throw invalid(`${name} must be a boolean`);
	return value;
}

function resolveRotation(rotation: unknown): TResolvedRotation | false {
	if (rotation === false) return false;
	if (typeof rotation !== 'object' || rotation === null) throw invalid('rotation must be an object or false');
	const given = rotation as IFileRotationOptions;
	return {
		maxFileSize: integer('rotation.maxFileSize', given.maxFileSize ?? 10 * 1024 * 1024, 1024),
		maxArchives: integer('rotation.maxArchives', given.maxArchives ?? 5, 1, 100),
		gzip: flag('rotation.gzip', given.gzip ?? false),
		daily: flag('rotation.daily', given.daily ?? false),
		maxTotalArchiveSize: integer('rotation.maxTotalArchiveSize', given.maxTotalArchiveSize ?? 0, 0),
	};
}

export function ResolveFileOptions(options: IFileTransportOptions): IResolvedFileOptions {
	if (typeof options !== 'object' || options === null) throw invalid('FileTransport needs options');
	const { filePath, formatter, onError } = options;
	if (typeof filePath !== 'string' || filePath.trim() === '' || filePath.includes('\0')) {
		throw invalid('filePath must be a non-empty path');
	}
	if (formatter !== undefined && typeof formatter?.Format !== 'function') throw invalid('formatter must have a Format method');
	if (onError !== undefined && typeof onError !== 'function') throw invalid('onError must be a function');
	return {
		rotation: resolveRotation(options.rotation ?? {}),
		maxQueuedBytes: integer('maxQueuedBytes', options.maxQueuedBytes ?? 8 * 1024 * 1024, 1),
	};
}
