import { expect } from 'vitest';

/**
 * A setup file of Vitest: the texts of both languages are there from the start, as in an
 * app that has already shown them. A spec changes the language and finds its texts at
 * once.
 *
 * Only for the specs of the app: to read the texts is to read the UI kit, and a spec of
 * the kit puts something of its own in place of a part of it before it is read.
 */
const path = expect.getState().testPath?.replaceAll('\\', '/') ?? '';

if (!path.includes('/src/libs/')) {
	const { loadAppTexts } = await import('../texts.hook.ts');

	await Promise.all([loadAppTexts('en'), loadAppTexts('es')]);
}
