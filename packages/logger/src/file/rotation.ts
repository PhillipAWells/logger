import { randomBytes } from 'node:crypto';
import { constants } from 'node:fs';
import { open, readdir, lstat, rename, rm } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { createGzip } from 'node:zlib';

import type { TResolvedRotation } from './options.js';

const FILE_MODE = 0o600;

/** A log file could not be rotated. */
export class FileRotationError extends Error {
	public readonly code = 'FILE_ROTATION_ERROR';

	constructor(message: string, options?: ErrorOptions) {
		super(message, options);
		this.name = 'FileRotationError';
	}
}

interface IArchive {
	readonly path: string;
	readonly index: number;
	readonly suffix: '' | '.gz';
	readonly size: number;
}

// Files and links named `<base>.N` or `<base>.N.gz`, oldest first. Anything else is left alone.
async function listArchives(filePath: string): Promise<IArchive[]> {
	const directory = dirname(filePath);
	const escaped = basename(filePath).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
	const pattern = new RegExp(`^${escaped}\\.([1-9]\\d*)(\\.gz)?$`);
	const archives: IArchive[] = [];
	for (const name of await readdir(directory)) {
		const match = pattern.exec(name);
		if (!match) continue;
		const path = join(directory, name);
		const stats = await lstat(path);
		if (!stats.isFile() && !stats.isSymbolicLink()) continue;
		archives.push({ path, index: Number(match[1]), suffix: match[2] ? '.gz' : '', size: stats.size });
	}
	return archives.sort((a, b) => b.index - a.index);
}

// Compresses through an exclusively created temporary file, so nothing is written through a link.
async function compress(source: string): Promise<void> {
	const target = `${source}.gz`;
	const temporary = `${target}.${randomBytes(6).toString('hex')}.tmp`;
	const input = await open(source, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
	try {
		const output = await open(temporary, 'wx', FILE_MODE);
		try {
			await output.chmod(FILE_MODE);
			// The streams close their handles; closing again below is then a no-op.
			await pipeline(input.createReadStream(), createGzip(), output.createWriteStream());
		} finally {
			await output.close();
		}
		await rename(temporary, target);
	} catch (error) {
		await rm(temporary, { force: true });
		throw error;
	} finally {
		await input.close();
	}
	await rm(source);
}

const unique = (path: string, kind: string): string => `${path}.${randomBytes(6).toString('hex')}.${kind}`;

// The log file leaves its name first and no archive is deleted until it has become `<file>.1`,
// so a rotation that fails, however often it is retried, loses nothing.
async function shift(filePath: string, maxArchives: number): Promise<void> {
	const active = unique(filePath, 'rotating');
	await rename(filePath, active);
	const moved: { readonly from: string; readonly to: string }[] = [];
	const expired: string[] = [];
	try {
		for (const archive of await listArchives(filePath)) {
			const drop = archive.index >= maxArchives;
			const to = drop ? unique(archive.path, 'expired') : `${filePath}.${archive.index + 1}${archive.suffix}`;
			await rename(archive.path, to);
			moved.push({ from: archive.path, to });
			if (drop) expired.push(to);
		}
		await rename(active, `${filePath}.1`);
	} catch (error) {
		try {
			for (const { from, to } of moved.reverse()) await rename(to, from);
		} catch {
			// Stop here: undoing the earlier moves could overwrite the one that is stuck.
		}
		await rename(active, filePath);
		throw error;
	}
	for (const path of expired) await rm(path);
}

/** Moves the closed log file into the archives. */
export async function RotateFiles(filePath: string, rotation: TResolvedRotation): Promise<void> {
	try {
		await shift(filePath, rotation.maxArchives);
		if (rotation.gzip) await compress(`${filePath}.1`);
		if (rotation.maxTotalArchiveSize > 0) await enforceTotalSize(filePath, rotation.maxTotalArchiveSize);
	} catch (error) {
		throw new FileRotationError(`failed to rotate ${basename(filePath)}`, { cause: error });
	}
}

async function enforceTotalSize(filePath: string, limit: number): Promise<void> {
	const archives = await listArchives(filePath);
	let total = archives.reduce((sum, archive) => sum + archive.size, 0);
	for (const archive of archives) {
		if (total <= limit) break;
		await rm(archive.path);
		total -= archive.size;
	}
}
