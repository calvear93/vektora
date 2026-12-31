/** What the build that is running was made from, written in it as it is made. */
export interface Build {
	/** When it was made, as an ISO date. */
	at: string;
	/** The commit it was made from, short; empty with no Git, and with a `+` when files
	 * had changed since. */
	commit: string;
}

/** Replaced by the build: there is none in the tests. */
declare const __BUILD__: Build | undefined;

export const BUILD: Build =
	typeof __BUILD__ === 'undefined' ? { at: '', commit: '' } : __BUILD__;

/**
 * What tells one installation from another, as lines to paste where a problem is told. It
 * has nothing of the person: not their folders, nor their name or their accounts.
 *
 * @param facts - each thing and what it is; the ones not known are left out
 *
 * @returns the lines
 */
export const detailsOf = (facts: ReadonlyArray<readonly [string, string]>) =>
	facts
		.filter(([, value]) => value)
		.map(([name, value]) => `${name}: ${value}`)
		.join('\n');
