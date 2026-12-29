import { mkdir, mkdtemp, readdir, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { LoggerError } from '../src/errors.js';
import { ResolveFileOptions, type IFileTransportOptions, type TResolvedRotation } from '../src/file/options.js';
import { FileRotationError, RotateFiles } from '../src/file/rotation.js';

// POSIX modes do not exist on Windows, and creating links there needs extra privileges.
const windows = process.platform === 'win32';

let directory: string;
let file: string;

beforeEach(async () => {
	directory = await mkdtemp(join(tmpdir(), 'logger-rotation-'));
	file = join(directory, 'app.log');
});

afterEach(() => rm(directory, { recursive: true, force: true }));

const rotation = (overrides: Partial<TResolvedRotation> = {}): TResolvedRotation => ({
	maxFileSize: 1024,
	maxArchives: 3,
	gzip: false,
	daily: false,
	maxTotalArchiveSize: 0,
	...overrides,
});

async function rotate(content: string, options = rotation()): Promise<void> {
	await writeFile(file, content);
	await RotateFiles(file, options);
}

const names = async (): Promise<string[]> => (await readdir(directory)).sort();
const text = (name: string): Promise<string> => readFile(join(directory, name), 'utf8');

describe('ResolveFileOptions', () => {
	it('has the documented defaults', () => {
		expect(ResolveFileOptions({ filePath: 'a.log' })).toEqual({
			rotation: { maxFileSize: 10 * 1024 * 1024, maxArchives: 5, gzip: false, daily: false, maxTotalArchiveSize: 0 },
			maxQueuedBytes: 8 * 1024 * 1024,
		});
		expect(ResolveFileOptions({ filePath: 'a.log', rotation: false }).rotation).toBe(false);
	});

	it.each([
		{ filePath: '' },
		{ filePath: ' ' },
		{ filePath: 'a\0b' },
		{ rotation: true },
		{ rotation: { maxFileSize: 1023 } },
		{ rotation: { maxFileSize: 1.5e3 + 0.5 } },
		{ rotation: { maxArchives: 0 } },
		{ rotation: { maxArchives: 101 } },
		{ rotation: { gzip: 'yes' } },
		{ rotation: { daily: 1 } },
		{ rotation: { maxTotalArchiveSize: -1 } },
		{ maxQueuedBytes: 0 },
		{ formatter: {} },
		{ onError: 'x' },
	])('rejects %o', (invalid) => {
		const options = { filePath: 'a.log', ...invalid } as unknown as IFileTransportOptions;
		expect(() => ResolveFileOptions(options)).toThrow(LoggerError);
		expect(() => ResolveFileOptions(options)).toThrow(expect.objectContaining({ code: 'INVALID_OPTIONS' }) as Error);
	});
});

describe('RotateFiles', () => {
	it('shifts archives in order and keeps maxArchives', async () => {
		for (const content of ['1', '2', '3', '4']) await rotate(content);
		expect(await names()).toEqual(['app.log.1', 'app.log.2', 'app.log.3']);
		expect(await Promise.all((await names()).map(text))).toEqual(['4', '3', '2']);
	});

	it('leaves other files alone', async () => {
		const others = ['app.log.bak', 'app.log.01', 'appXlog.1', 'other.log.1'];
		for (const name of others) await writeFile(join(directory, name), name);
		await mkdir(join(directory, 'app.log.7'));
		for (const content of ['1', '2']) await rotate(content, rotation({ maxArchives: 1 }));
		expect(await names()).toEqual(['app.log.01', 'app.log.1', 'app.log.7', 'app.log.bak', 'appXlog.1', 'other.log.1']);
	});

	it('compresses archives and leaves no temporary file', async () => {
		await rotate('one', rotation({ gzip: true }));
		await rotate('two', rotation({ gzip: true }));
		expect(await names()).toEqual(['app.log.1.gz', 'app.log.2.gz']);
		expect(gunzipSync(await readFile(`${file}.1.gz`)).toString()).toBe('two');
		expect(gunzipSync(await readFile(`${file}.2.gz`)).toString()).toBe('one');
	});

	it('keeps the uncompressed archive when compression fails', async () => {
		await mkdir(`${file}.1.gz`);
		await writeFile(join(`${file}.1.gz`, 'keep'), '');
		await expect(rotate('one', rotation({ gzip: true }))).rejects.toThrow(FileRotationError);
		expect(await names()).toEqual(['app.log.1', 'app.log.1.gz']);
		expect(await text('app.log.1')).toBe('one');
	});

	it('removes the oldest archives over the total size', async () => {
		for (const content of ['aaaa', 'bbbb', 'cccc']) await rotate(content, rotation({ maxTotalArchiveSize: 9 }));
		expect(await names()).toEqual(['app.log.1', 'app.log.2']);
		expect(await text('app.log.2')).toBe('bbbb');
	});

	it('reports failures with their cause', async () => {
		await expect(RotateFiles(file, rotation())).rejects.toMatchObject({
			name: 'FileRotationError',
			code: 'FILE_ROTATION_ERROR',
			cause: expect.objectContaining({ code: 'ENOENT' }) as Error,
		});
	});

	it.skipIf(windows)('writes compressed archives with mode 0600 (POSIX)', async () => {
		await rotate('one', rotation({ gzip: true }));
		expect((await stat(`${file}.1.gz`)).mode & 0o777).toBe(0o600);
	});

	it.skipIf(windows)('replaces a link at an archive path without writing through it (POSIX)', async () => {
		const victim = join(directory, 'victim');
		await writeFile(victim, 'untouched');
		await symlink(victim, `${file}.1`);
		await symlink(victim, `${file}.1.gz`);
		await rotate('one', rotation({ gzip: true, maxArchives: 1 }));
		expect(await text('victim')).toBe('untouched');
		expect(await names()).toEqual(['app.log.1.gz', 'victim']);
	});
});
