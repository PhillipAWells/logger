import { mkdir, mkdtemp, readdir, readFile, rm, stat, symlink, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { FileRotationError, FileTransport, type IFileTransportOptions } from '../src/file/index.js';
import { TextLogFormatter } from '../src/formatters.js';
import { LogManager } from '../src/manager.js';
import { diagnostics, entry } from './helpers.js';

const windows = process.platform === 'win32';

let directory: string;
let file: string;
const open: FileTransport[] = [];

beforeEach(async () => {
	directory = await mkdtemp(join(tmpdir(), 'logger-file-'));
	file = join(directory, 'app.log');
});

afterEach(async () => {
	await Promise.all(open.splice(0).map((transport) => transport.Close()));
	await rm(directory, { recursive: true, force: true });
});

function create(options: Partial<IFileTransportOptions> = {}): { transport: FileTransport; errors: Error[] } {
	const errors: Error[] = [];
	const transport = new FileTransport({ filePath: file, onError: (error) => void errors.push(error), ...options });
	open.push(transport);
	return { transport, errors };
}

const messages = async (path = file): Promise<string[]> =>
	(await readFile(path, 'utf8'))
		.trimEnd()
		.split('\n')
		.map((line) => (JSON.parse(line) as { message: string }).message);

describe('FileTransport', () => {
	it('registers nothing and writes JSON lines in order', async () => {
		const { transport } = create({ filePath: join(directory, 'nested', 'app.log') });
		expect(LogManager.Global.Stats().transports).toBe(0);
		await transport.Ready();
		for (let index = 0; index < 50; index++) void transport.OnPosted(entry({ message: String(index) }));
		await transport.Flush();
		expect(await messages(join(directory, 'nested', 'app.log'))).toEqual(Array.from({ length: 50 }, (_, index) => String(index)));
	});

	it('resolves a relative path once, at construction, and takes a formatter', async () => {
		const elsewhere = join(directory, 'elsewhere');
		await mkdir(elsewhere);
		const cwd = process.cwd();
		try {
			process.chdir(directory);
			const { transport } = create({ filePath: 'app.log', formatter: new TextLogFormatter() });
			process.chdir(elsewhere);
			void transport.OnPosted(entry());
			await transport.Close();
		} finally {
			process.chdir(cwd);
		}
		expect(await readdir(elsewhere)).toEqual([]);
		expect(await readFile(file, 'utf8')).toBe('[2026-04-30T12:00:00.000Z] [INFO] m\n');
	});

	it('appends to an existing file', async () => {
		await writeFile(file, '{"message":"old"}\n');
		const { transport } = create();
		void transport.OnPosted(entry({ message: 'new' }));
		await transport.Flush();
		expect(await messages()).toEqual(['old', 'new']);
	});

	it('closes once and ignores later entries', async () => {
		const { transport } = create();
		void transport.OnPosted(entry({ message: 'a' }));
		await Promise.all([transport.Close(), transport.Close()]);
		expect(transport.OnPosted(entry({ message: 'b' }))).toBeUndefined();
		await transport.Flush();
		expect(await messages()).toEqual(['a']);
	});

	it('rejects a path that is not a regular file, then drops with one report', async () => {
		await mkdir(file);
		const { transport, errors } = create();
		const queued = transport.OnPosted(entry());
		await expect(transport.Ready()).rejects.toThrow('not a regular file');
		await queued;
		void transport.OnPosted(entry());
		await transport.Flush();
		expect(errors).toHaveLength(1);
		expect(transport.DroppedCount).toBe(2);
	});

	it.skipIf(windows)('rejects a symbolic link (POSIX; links need privileges on Windows)', async () => {
		await writeFile(join(directory, 'victim'), '');
		await symlink(join(directory, 'victim'), file);
		const { transport } = create();
		await expect(transport.Ready()).rejects.toThrow('symbolic link');
		void transport.OnPosted(entry());
		await transport.Flush();
		expect(await readFile(join(directory, 'victim'), 'utf8')).toBe('');
	});

	it.skipIf(windows)('creates private directories and files (POSIX modes)', async () => {
		const nested = join(directory, 'logs');
		const { transport } = create({ filePath: join(nested, 'app.log') });
		await transport.Ready();
		expect((await stat(nested)).mode & 0o777).toBe(0o700);
		expect((await stat(join(nested, 'app.log'))).mode & 0o777).toBe(0o600);
	});

	it('drops entries past the queue limit and reports once', async () => {
		const { transport, errors } = create({ maxQueuedBytes: 200 });
		for (let index = 0; index < 5; index++) void transport.OnPosted(entry({ message: String(index) }));
		await transport.Flush();
		expect(await messages()).toEqual(['0', '1']);
		expect(transport.DroppedCount).toBe(3);
		expect(errors).toHaveLength(1);
		void transport.OnPosted(entry({ message: 'again' }));
		await transport.Flush();
		expect(await messages()).toEqual(['0', '1', 'again']);
	});

	it('rotates by size', async () => {
		const { transport } = create({ rotation: { maxFileSize: 1024 } });
		const message = 'x'.repeat(600);
		for (let index = 0; index < 3; index++) void transport.OnPosted(entry({ message }));
		await transport.Flush();
		expect((await readdir(directory)).sort()).toEqual(['app.log', 'app.log.1', 'app.log.2']);
	});

	it('does not rotate when disabled', async () => {
		const { transport } = create({ rotation: false });
		for (let index = 0; index < 3; index++) void transport.OnPosted(entry({ message: 'x'.repeat(600) }));
		await transport.Flush();
		expect(await readdir(directory)).toEqual(['app.log']);
	});

	it.each([
		[true, ['app.log', 'app.log.1']],
		[false, ['app.log']],
	])('with daily %s handles a file from an earlier day', async (daily, expected) => {
		await writeFile(file, '{"message":"old"}\n');
		const yesterday = new Date(Date.now() - 2 * 86_400_000);
		await utimes(file, yesterday, yesterday);
		const { transport } = create({ rotation: { daily } });
		void transport.OnPosted(entry({ message: 'new' }));
		void transport.OnPosted(entry({ message: 'newer' }));
		await transport.Flush();
		expect((await readdir(directory)).sort()).toEqual(expected);
	});

	it('passes a rotation failure to onError and keeps writing', async () => {
		await mkdir(`${file}.1`);
		await writeFile(join(`${file}.1`, 'keep'), '');
		const { transport, errors } = create({ rotation: { maxFileSize: 1024 } });
		for (const message of ['a', 'b']) void transport.OnPosted(entry({ message: message.repeat(600) }));
		await transport.Flush();
		expect(errors[0]).toBeInstanceOf(FileRotationError);
		expect(await messages()).toHaveLength(2);
	});

	it('contains a throwing or rejecting onError and a throwing formatter', async () => {
		const lines = diagnostics();
		for (const onError of [
			() => {
				throw new Error('handler');
			},
			() => Promise.reject(new Error('handler')),
		]) {
			const { transport } = create({
				onError,
				formatter: {
					Format: () => {
						throw new Error('format');
					},
				},
			});
			expect(() => transport.OnPosted(entry())).not.toThrow();
			await transport.Close();
		}
		expect(lines).toEqual(['[FileTransport] onError error suppressed: handler', '[FileTransport] onError error suppressed: handler']);
	});

	it('reports to console.error without onError', async () => {
		const lines = diagnostics();
		await mkdir(file);
		const transport = new FileTransport({ filePath: file });
		await transport.Flush();
		expect(lines).toEqual(['[FileTransport] error suppressed: the log path is a symbolic link or not a regular file']);
	});
});
