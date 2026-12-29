import { mkdir, mkdtemp, readdir, readFile, rename, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { LoggerError } from '../src/errors.js';
import { ResolveFileOptions, type IFileTransportOptions, type TResolvedRotation } from '../src/file/options.js';
import { FileRotationError, RotateFiles } from '../src/file/rotation.js';

vi.mock('node:fs/promises', async (importOriginal) => {
	const actual = await importOriginal<typeof import('node:fs/promises')>();
	return { ...actual, rename: vi.fn(actual.rename) };
});

const actualRename = (await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises')).rename;

/** Makes `rename` fail like a file held by another program, for the pairs that `fails` selects. */
function lock(fails: (from: string, to: string) => boolean): void {
	vi.mocked(rename).mockImplementation((from, to) =>
		fails(String(from), String(to)) ? Promise.reject(Object.assign(new Error('busy'), { code: 'EBUSY' })) : actualRename(from, to),
	);
}

// POSIX modes do not exist on Windows, and creating links there needs extra privileges.
const windows = process.platform === 'win32';

let directory: string;
let file: string;

beforeEach(async () => {
	directory = await mkdtemp(join(tmpdir(), 'logger-rotation-'));
	file = join(directory, 'app.log');
});

afterEach(async () => {
	vi.mocked(rename).mockImplementation(actualRename);
	await rm(directory, { recursive: true, force: true });
});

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
const contents = async (): Promise<Record<string, string>> =>
	Object.fromEntries(await Promise.all((await names()).map(async (name) => [name, await text(name)] as const)));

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

	it.each([
		['the log file', (from: string) => from === file],
		['an archive', (from: string) => from === `${file}.1`],
		['the move to the first archive', (from: string, to: string) => from !== file && to === `${file}.1` && from.endsWith('.rotating')],
	])('loses nothing when renaming %s keeps failing', async (_, fails) => {
		for (const content of ['1', '2', '3']) await rotate(content);
		await writeFile(file, 'active');
		const before = await contents();
		lock(fails);
		for (let attempt = 0; attempt < 5; attempt++) await expect(RotateFiles(file, rotation())).rejects.toThrow(FileRotationError);
		expect(await contents()).toEqual(before);
	});

	it('loses nothing when a directory is in the place of the first archive', async () => {
		await mkdir(`${file}.1`);
		await writeFile(`${file}.2`, 'two');
		await writeFile(`${file}.3`, 'three');
		for (let attempt = 0; attempt < 5; attempt++) await expect(rotate('active')).rejects.toThrow(FileRotationError);
		expect(await names()).toEqual(['app.log', 'app.log.1', 'app.log.2', 'app.log.3']);
		expect([await text('app.log'), await text('app.log.2'), await text('app.log.3')]).toEqual(['active', 'two', 'three']);
	});

	it('overwrites nothing when undoing a failed rotation also fails', async () => {
		for (const content of ['1', '2', '3']) await rotate(content);
		await writeFile(file, 'active');
		// Archive 1 cannot move up, and archive 2, already at 3, cannot move back.
		lock((from, to) => from === `${file}.1` || (from === `${file}.3` && to === `${file}.2`));
		await expect(RotateFiles(file, rotation())).rejects.toThrow(FileRotationError);
		expect(Object.values(await contents()).sort()).toEqual(['1', '2', '3', 'active']);
		expect(await text('app.log')).toBe('active');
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
