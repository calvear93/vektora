import type { AppTexts } from '../i18n/en.ts';

/** The code of what has no words of its own: its detail is what is shown. */
export const OTHER_ERROR = 'other';

/**
 * What a command of the core says when it cannot do what it was asked: a code the app has
 * words for, what those words are written with, and the detail as the core told it.
 */
export class AppError extends Error {
	readonly code: string;

	readonly args: Record<string, string>;

	/** The words of the core, or of the program that failed: in English, as they came. */
	readonly detail: string;

	constructor(
		code: string,
		detail: string,
		args: Record<string, string> = {},
	) {
		super(detail);
		this.name = 'AppError';
		this.code = code;
		this.args = args;
		this.detail = detail;
	}

	// whoever writes it as a text has its words, with no name before them
	override toString() {
		return this.detail;
	}
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === 'object' && value !== null;

/**
 * What a command threw, as an error of the app: the core sends a code with its detail,
 * and anything else keeps its words under the code of what has none.
 *
 * @param error - what was thrown
 *
 * @returns the error
 */
export const appErrorOf = (error: unknown): AppError => {
	if (error instanceof AppError) return error;

	if (
		isRecord(error) &&
		typeof error.code === 'string' &&
		typeof error.detail === 'string'
	) {
		const args = isRecord(error.args) ? error.args : {};

		return new AppError(
			error.code,
			error.detail,
			Object.fromEntries(
				Object.entries(args).map(([name, value]) => [
					name,
					String(value),
				]),
			),
		);
	}

	return new AppError(
		OTHER_ERROR,
		error instanceof Error ? error.message : String(error),
	);
};

type ErrorTexts = Record<
	string,
	((args: Record<string, string>) => string) | string | undefined
>;

/**
 * What to tell the person of an error, in their language: the text of its code, and the
 * detail of the core when the code has none.
 *
 * @param error - what was thrown
 * @param texts - the texts of the app
 *
 * @returns the text
 */
export const errorText = (error: unknown, texts: AppTexts): string => {
	const known = appErrorOf(error);
	const text = (texts.errors as ErrorTexts)[known.code];

	if (text === undefined) return known.detail;

	return typeof text === 'string' ? text : text(known.args);
};

/**
 * What the core said of an error, for under its text: nothing when the text is already
 * those words.
 *
 * @param error - what was thrown
 * @param texts - the texts of the app
 *
 * @returns the detail, if it adds something
 */
export const errorDetail = (
	error: unknown,
	texts: AppTexts,
): string | undefined => {
	const known = appErrorOf(error);

	return known.detail && known.detail !== errorText(known, texts)
		? known.detail
		: undefined;
};
