/** What an environment is for, told by its name: a colour that warns before sending. */
export type EnvironmentTone =
	'danger' | 'info' | 'neutral' | 'success' | 'warning';

const KINDS: ReadonlyArray<readonly [EnvironmentTone, RegExp]> = [
	['danger', /^(?:live|main|prd|prod|produccion|producción|production)$/iu],
	[
		'warning',
		/^(?:certificacion|certificación|homologacion|homologación|pre|preprod|qa|qas|stage|staging|stg|test|testing|uat)$/iu,
	],
	[
		'success',
		/^(?:desarrollo|dev|develop|development|local|localhost|sandbox)$/iu,
	],
];

/**
 * The colour of an environment: red for the one people use, amber for the ones where
 * it is tried, green for the ones where nothing breaks.
 *
 * @param name - the name of the environment; empty for none
 *
 * @returns the tone it is shown in
 */
export const environmentTone = (name: string): EnvironmentTone => {
	if (name === '') return 'neutral';

	const words = name.split(/[\s\-._]+/u);

	return (
		KINDS.find(([, kind]) => words.some((word) => kind.test(word)))?.[0] ??
		'info'
	);
};
