import { appTexts } from '../i18n/texts.hook.ts';
import { errorDetail, errorText } from './app-error.ts';

/**
 * What to tell the person of an error, in the language the app is in: the text of its
 * code, or its own words when it has none.
 *
 * @param error - what was thrown
 *
 * @returns the text
 */
export const errorWords = (error: unknown): string =>
	errorText(error, appTexts());

/**
 * Why a step of a run did not reach its end, in the language the app is in. What the core
 * said goes after it: of a request that could not be made, that is what tells why.
 *
 * @param step - the step
 *
 * @returns the text; nothing when it reached its end
 */
export const stepWords = (step: {
	error: string | null;
	problem?: unknown;
}): string | null => {
	if (!step.problem) return step.error;

	const detail = errorDetail(step.problem, appTexts());
	const text = errorText(step.problem, appTexts());

	return detail ? `${text} (${detail})` : text;
};
