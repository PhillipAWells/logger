/** Machine-readable codes of {@link LoggerError}. */
export type TLoggerErrorCode = 'INVALID_LOG_LEVEL' | 'INVALID_MAX_ENTRIES' | 'INVALID_METADATA_MERGE' | 'INVALID_OPTIONS';

/** Every validation failure of this library. */
export class LoggerError extends Error {
	public readonly code: TLoggerErrorCode;

	constructor(message: string, code: TLoggerErrorCode, options?: ErrorOptions) {
		super(message, options);
		this.name = 'LoggerError';
		this.code = code;
	}
}
