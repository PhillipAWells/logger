// C0 and C1 controls, line and paragraph separators and the format characters.
// The ranges are spelled out so that every implementation escapes the same set.
const UNSAFE =
	// eslint-disable-next-line no-control-regex -- these characters are what gets escaped
	/[\u{0}-\u{1f}\u{7f}-\u{9f}\u{ad}\u{600}-\u{605}\u{61c}\u{6dd}\u{70f}\u{890}-\u{891}\u{8e2}\u{180e}\u{200b}-\u{200f}\u{2028}-\u{202e}\u{2060}-\u{2064}\u{2066}-\u{206f}\u{feff}\u{fff9}-\u{fffb}\u{110bd}\u{110cd}\u{13430}-\u{1343f}\u{1bca0}-\u{1bca3}\u{1d173}-\u{1d17a}\u{e0000}-\u{e007f}]/gu;

function escapeCharacter(character: string): string {
	if (character === '\r') return '\\r';
	if (character === '\n') return '\\n';
	const code = character.codePointAt(0) as number;
	return code <= 0xff ? `\\x${code.toString(16).padStart(2, '0')}` : `\\u{${code.toString(16)}}`;
}

/** Escapes control, separator and invisible formatting characters, so that text cannot forge log lines. */
export function SanitizeControlChars(value: string): string {
	return value.replace(UNSAFE, escapeCharacter);
}
