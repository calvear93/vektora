/**
 * What can be done to a text that is chosen, by what it is about, in the order it is
 * offered. The names are also the ones of its shortcuts: none has a key until the person
 * gives it one.
 */
export const TEXT_ACTIONS = {
	names: [
		'textUpper',
		'textLower',
		'textTitle',
		'textSentence',
		'textCamel',
		'textPascal',
		'textSnake',
		'textConstant',
		'textKebab',
		'textDot',
		'textSwap',
	],
	clean: [
		'textNormalize',
		'textAccents',
		'textAccentsButEnye',
		'textQuotes',
		'textSymbols',
		'textPlain',
		'textSlug',
		'textTrim',
		'textCollapse',
		'textInvisible',
	],
	lines: [
		'textSort',
		'textSortDown',
		'textUnique',
		'textNoEmpty',
		'textJoin',
		'textNumber',
	],
	convert: [
		'textToBase64',
		'textFromBase64',
		'textToUrl',
		'textFromUrl',
		'textToHtml',
		'textFromHtml',
		'textToJson',
		'textFromJson',
	],
} as const;

export type TextFamily = keyof typeof TEXT_ACTIONS;

export type TextAction = (typeof TEXT_ACTIONS)[TextFamily][number];

export const TEXT_FAMILIES = Object.keys(TEXT_ACTIONS) as TextFamily[];

export const ALL_TEXT_ACTIONS: readonly TextAction[] =
	Object.values(TEXT_ACTIONS).flat();
