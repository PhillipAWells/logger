import { describe, expect, it } from 'vitest';

import { LoggerError } from '../src/errors.js';
import { StreamTransport, type IStreamTransportOptions } from '../src/transports/stream.js';
import { diagnostics, entry } from './helpers.js';

describe('StreamTransport', () => {
	it('requires a stream', () => {
		expect(() => new StreamTransport({} as IStreamTransportOptions)).toThrow(LoggerError);
		expect(() => new StreamTransport(undefined as unknown as IStreamTransportOptions)).toThrow();
	});

	it('writes each line once', () => {
		const chunks: string[] = [];
		new StreamTransport({ stream: { write: (chunk) => chunks.push(chunk) } }).OnPosted(entry());
		expect(chunks).toEqual(['[2026-04-30T12:00:00.000Z] [INFO] m\n']);
	});

	it('reports a failing writer and keeps working', () => {
		const lines = diagnostics();
		const chunks: string[] = [];
		const transport = new StreamTransport({
			stream: {
				write: (chunk) => {
					if (chunks.push(chunk) === 1) throw new Error('boom');
				},
			},
		});
		transport.OnPosted(entry());
		transport.OnPosted(entry());
		expect(chunks).toHaveLength(2);
		expect(lines).toEqual(['[StreamTransport] OnPosted() error suppressed: boom']);
	});

	it('returns an asynchronous write so that it can be contained', async () => {
		const transport = new StreamTransport({ stream: { write: () => Promise.reject(new Error('later')) } });
		await expect(transport.OnPosted(entry())).rejects.toThrow('later');
	});
});
