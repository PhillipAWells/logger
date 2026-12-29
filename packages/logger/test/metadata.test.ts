import { describe, expect, it } from 'vitest';

import { MergeRecords, NormalizeMetadata } from '../src/metadata.js';
import { vectors } from './helpers.js';

interface IMergeVector {
	name: string;
	manager: { metadata: Record<string, unknown> };
	logger: { metadata: Record<string, unknown> };
	call: { metadata: Record<string, unknown> };
	expected: { metadata: Record<string, unknown> };
}

describe('NormalizeMetadata', () => {
	it.each([undefined, null, {}])('gives empty metadata for %s', (input) => {
		expect(NormalizeMetadata(input)).toEqual({});
	});

	it('wraps arrays and primitives', () => {
		expect(NormalizeMetadata([1, 2])).toEqual({ value: [1, 2] });
		expect(NormalizeMetadata('text')).toEqual({ value: 'text' });
		expect(NormalizeMetadata(0)).toEqual({ value: 0 });
		expect(NormalizeMetadata(false)).toEqual({ value: false });
		expect(NormalizeMetadata(() => 1)).toEqual({});
	});

	it('describes errors at any depth', () => {
		const root = new TypeError('root');
		const error = new Error('outer', { cause: new Error('middle', { cause: root }) });
		const expected = { error: 'outer', name: 'Error', stack: error.stack, cause: ['middle', 'root'] };
		expect(NormalizeMetadata(error)).toEqual(expected);
		expect(NormalizeMetadata({ a: [{ error }] })).toEqual({ a: [{ error: expected }] });
	});

	it('limits the cause chain and stops at a repeat', () => {
		let chain = new Error('0');
		for (let index = 1; index <= 20; index++) chain = new Error(String(index), { cause: chain });
		expect(NormalizeMetadata(chain)['cause']).toHaveLength(16);

		const first = new Error('first');
		const second = new Error('second', { cause: first });
		first.cause = second;
		expect(NormalizeMetadata(first)['cause']).toEqual(['second']);
	});

	it('follows the JSON rules', () => {
		expect(
			NormalizeMetadata({
				big: 10n,
				nan: Number.NaN,
				infinite: -Infinity,
				skipped: undefined,
				fn: () => 1,
				symbol: Symbol('s'),
				list: [undefined, () => 1],
				date: new Date(0),
				custom: { toJSON: () => ({ kept: 1n }) },
				boxed: new String('s'),
			}),
		).toEqual({
			big: '10',
			nan: 'NaN',
			infinite: '-Infinity',
			list: [null, null],
			date: '1970-01-01T00:00:00.000Z',
			custom: { kept: '1' },
			boxed: 's',
		});
	});

	it('marks cycles but copies shared references', () => {
		const shared = { n: 1 };
		const input: Record<string, unknown> = { a: shared, b: shared };
		input['self'] = input;
		expect(NormalizeMetadata(input)).toEqual({ a: { n: 1 }, b: { n: 1 }, self: '[Circular]' });
	});

	it('empties containers at depth 10', () => {
		let nested: unknown = 'leaf';
		for (let index = 11; index >= 1; index--) nested = { [`d${index}`]: nested };
		expect(JSON.stringify(NormalizeMetadata(nested))).toBe('{"d1":{"d2":{"d3":{"d4":{"d5":{"d6":{"d7":{"d8":{"d9":{"d10":{}}}}}}}}}}}');
	});

	it('stops after 10,000 values', () => {
		const list = NormalizeMetadata({ list: new Array<number>(20_000).fill(1), after: 1 });
		const items = list['list'] as unknown[];
		expect(items).toHaveLength(10_000);
		expect(items.at(-1)).toBe('[Truncated]');
		expect(list['after']).toBe('[Truncated]');
	});

	it('survives throwing getters, toJSON and proxies', () => {
		const fail = (): never => {
			throw new Error('no');
		};
		const hostile = {
			ok: 1,
			get bad(): never {
				return fail();
			},
			json: { toJSON: fail },
		};
		expect(NormalizeMetadata(hostile)).toEqual({ ok: 1, bad: '[Unserializable]', json: '[Unserializable]' });
		expect(NormalizeMetadata({ toJSON: fail })).toEqual({ value: '[Unserializable]' });
		expect(() => NormalizeMetadata(new Proxy({}, { ownKeys: fail, getPrototypeOf: fail }))).not.toThrow();
	});

	it('keeps __proto__ as an own key', () => {
		const result = NormalizeMetadata(JSON.parse('{"__proto__":{"polluted":true}}'));
		expect(Object.keys(result)).toEqual(['__proto__']);
		expect(Object.getPrototypeOf(result)).toBe(Object.prototype);
		expect(({} as Record<string, unknown>)['polluted']).toBeUndefined();
		expect(Object.getPrototypeOf(MergeRecords({}, result))).toBe(Object.prototype);
	});

	it('shares no object with the input', () => {
		const input = { a: { b: [{ c: 1 }] } };
		const result = NormalizeMetadata(input);
		input.a.b[0]!.c = 2;
		expect(result).toEqual({ a: { b: [{ c: 1 }] } });
	});
});

describe('MergeRecords', () => {
	it.each(vectors<IMergeVector[]>('merge'))('$name', ({ manager, logger, call, expected }) => {
		const merged = MergeRecords(manager.metadata, logger.metadata, call.metadata);
		expect(JSON.stringify(merged)).toBe(JSON.stringify(expected.metadata));
	});
});
