const MAX_DEPTH = 10;
const MAX_VALUES = 10_000;
const MAX_CAUSES = 16;
const CIRCULAR = '[Circular]';
const TRUNCATED = '[Truncated]';
const UNSERIALIZABLE = '[Unserializable]';
const UNPRINTABLE = '<unprintable error>';

interface IWalk {
	visited: number;
	readonly ancestors: Set<object>;
}

/** Defines an own property, so that a `__proto__` key stays a key. */
export function SetOwn(target: Record<string, unknown>, key: string, value: unknown): void {
	Object.defineProperty(target, key, { value, enumerable: true, writable: true, configurable: true });
}

function isError(value: object): value is Error {
	return value instanceof Error || Object.prototype.toString.call(value) === '[object Error]';
}

function read(source: object, key: string): unknown {
	return (source as Record<string, unknown>)[key];
}

function errorText(error: unknown): string {
	try {
		if (typeof error === 'object' && error !== null && isError(error)) return String(error.message);
		return String(error);
	} catch {
		return UNPRINTABLE;
	}
}

function causesOf(error: Error): string[] {
	const causes: string[] = [];
	const seen = new Set<unknown>([error]);
	let current: unknown = error;
	try {
		while (causes.length < MAX_CAUSES) {
			current = typeof current === 'object' && current !== null ? read(current, 'cause') : undefined;
			if (current === undefined || current === null || seen.has(current)) break;
			seen.add(current);
			causes.push(errorText(current));
		}
	} catch {
		// A throwing `cause` getter ends the chain.
	}
	return causes;
}

function errorRecord(error: Error, depth: number): Record<string, unknown> {
	const record: Record<string, unknown> = {};
	if (depth >= MAX_DEPTH) return record;
	record['error'] = errorText(error);
	let name: unknown;
	let stack: unknown;
	try {
		name = error.name;
		stack = error.stack;
	} catch {
		// Both are optional detail.
	}
	record['name'] = typeof name === 'string' ? name : 'Error';
	if (typeof stack === 'string') record['stack'] = stack;
	const causes = causesOf(error);
	if (causes.length > 0) record['cause'] = depth + 1 >= MAX_DEPTH ? [] : causes;
	return record;
}

// What JSON would serialize in place of the value: the result of `toJSON`, with boxed primitives unwrapped.
function resolveJson(input: unknown): unknown {
	let value = input;
	if ((typeof value === 'object' && value !== null) || typeof value === 'bigint') {
		// Errors are converted before `toJSON`, which some error classes use to expose request details.
		if (typeof value === 'object' && isError(value)) return value;
		const toJSON = (value as { toJSON?: unknown }).toJSON;
		if (typeof toJSON === 'function') value = toJSON.call(value) as unknown;
	}
	if (value instanceof Number || value instanceof String || value instanceof Boolean) value = value.valueOf();
	return value;
}

// `undefined` means "leave out", as JSON does for functions, symbols and undefined.
function copyValue(input: unknown, depth: number, walk: IWalk): unknown {
	walk.visited += 1;
	if (walk.visited > MAX_VALUES) return TRUNCATED;
	try {
		return copyResolved(resolveJson(input), depth, walk);
	} catch {
		return UNSERIALIZABLE;
	}
}

function copyResolved(value: unknown, depth: number, walk: IWalk): unknown {
	switch (typeof value) {
		case 'string':
		case 'boolean':
			return value;
		case 'number':
			return Number.isFinite(value) ? value : String(value);
		case 'bigint':
			return String(value);
		case 'object':
			return value === null ? null : copyContainer(value, depth, walk);
		default:
			return undefined;
	}
}

function copyContainer(source: object, depth: number, walk: IWalk): unknown {
	if (isError(source)) return errorRecord(source, depth);
	if (walk.ancestors.has(source)) return CIRCULAR;
	if (Array.isArray(source)) {
		const items: unknown[] = [];
		if (depth >= MAX_DEPTH) return items;
		walk.ancestors.add(source);
		for (let index = 0; index < source.length; index++) {
			// Past the budget each container ends with one marker of its own.
			const last = walk.visited >= MAX_VALUES;
			let item: unknown;
			try {
				item = copyValue(source[index], depth + 1, walk);
			} catch {
				item = UNSERIALIZABLE;
			}
			items.push(item === undefined ? null : item);
			if (last) break;
		}
		walk.ancestors.delete(source);
		return items;
	}
	const record: Record<string, unknown> = {};
	if (depth >= MAX_DEPTH) return record;
	walk.ancestors.add(source);
	for (const key of Object.keys(source)) {
		// Past the budget each container ends with one marker of its own.
		const last = walk.visited >= MAX_VALUES;
		let item: unknown;
		try {
			item = copyValue(read(source, key), depth + 1, walk);
		} catch {
			item = UNSERIALIZABLE;
		}
		if (item !== undefined) SetOwn(record, key, item);
		if (last) break;
	}
	walk.ancestors.delete(source);
	return record;
}

/**
 * Copies any value into a metadata record that shares no object with the input and can always be
 * serialized to JSON. Never throws.
 */
export function NormalizeMetadata(input: unknown): Record<string, unknown> {
	if (input === undefined || input === null) return {};
	try {
		const value = resolveJson(input);
		const walk: IWalk = { visited: 0, ancestors: new Set() };
		// An object is the record itself; anything else is wrapped, one level down.
		const isRecord = typeof value === 'object' && value !== null && !Array.isArray(value);
		const copy = copyResolved(value, isRecord ? 0 : 1, walk);
		if (isRecord) return copy as Record<string, unknown>;
		return copy === undefined || copy === null ? {} : { value: copy };
	} catch {
		return { value: UNSERIALIZABLE };
	}
}

/** Shallow merge of normalized records: later layers win and a key keeps its first position. */
export function MergeRecords(...layers: ReadonlyArray<Readonly<Record<string, unknown>>>): Record<string, unknown> {
	const merged: Record<string, unknown> = {};
	for (const layer of layers) {
		for (const key of Object.keys(layer)) SetOwn(merged, key, layer[key]);
	}
	return merged;
}
