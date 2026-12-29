import { SanitizeControlChars } from './sanitize.js';

const MAX_DETAIL = 512;
let reporting = false;

function describe(error: unknown): string {
	try {
		return String(error instanceof Error ? error.message : error);
	} catch {
		return '<unprintable error>';
	}
}

function cut(text: string): string {
	return text.length > MAX_DETAIL ? `${text.slice(0, MAX_DETAIL)}...[truncated]` : text;
}

/** Writes one line about a failure inside the library to `console.error`. Never throws. */
export function Report(message: string, error?: unknown): void {
	// A patched console.error that logs again must not recurse through here.
	if (reporting) return;
	reporting = true;
	try {
		const detail = error === undefined ? '' : `: ${cut(SanitizeControlChars(cut(describe(error))))}`;
		console.error(`${message}${detail}`);
	} catch {
		// There is nowhere left to report to.
	} finally {
		reporting = false;
	}
}
