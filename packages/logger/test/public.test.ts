import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { FileTransport } from '../src/file/index.js';
import { Logger, LogManager, MemoryTransport } from '../src/index.js';

describe('package', () => {
	it('logs through Logger to memory and file', async () => {
		const directory = await mkdtemp(join(tmpdir(), 'logger-public-'));
		const manager = new LogManager();
		const memory = new MemoryTransport();
		const file = new FileTransport({ filePath: join(directory, 'app.log') });
		manager.RegisterTransport(memory);
		manager.RegisterTransport(file);
		new Logger('app', { service: 'test' }, manager).Warn('end to end', { n: 1 });
		await manager.Flush();
		await file.Close();
		const line = JSON.parse(await readFile(join(directory, 'app.log'), 'utf8')) as Record<string, unknown>;
		expect(line).toMatchObject({ level: 'warn', context: ['app'], message: 'end to end', metadata: { service: 'test', n: 1 } });
		expect(memory.GetLogs()[0]?.formatted).toContain('[WARN] [app] end to end {"service":"test","n":1}');
		await rm(directory, { recursive: true, force: true });
	});

	// Needs the build: the test target depends on it.
	it('can be imported by package name', () => {
		const script = `
			const main = await import('@pawells/logger');
			const file = await import('@pawells/logger/file');
			process.stdout.write([typeof main.Logger, typeof file.FileTransport, Object.getPrototypeOf(file.FileTransport) === main.LogTransport].join(' '));
		`;
		const output = execFileSync(process.execPath, ['--input-type=module', '--eval', script], {
			cwd: fileURLToPath(new URL('..', import.meta.url)),
			encoding: 'utf8',
		});
		expect(output.trim()).toBe('function function true');
	});
});
