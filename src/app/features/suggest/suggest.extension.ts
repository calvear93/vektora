import {
	acceptCompletion,
	autocompletion,
	closeCompletion,
	completeAnyWord,
	completionKeymap,
	type Completion,
	type CompletionContext,
	type CompletionResult,
	type CompletionSource,
	currentCompletions,
	moveCompletionSelection,
	snippetCompletion,
} from '@codemirror/autocomplete';
import { type Extension, Prec } from '@codemirror/state';
import { EditorView, keymap, tooltips } from '@codemirror/view';
import { iconElement } from '#libs/ui-core';
import { type LanguageId } from '../viewers/language.model.ts';
import { KEYWORDS, SNIPPETS } from './languages.data.ts';
import {
	hasPanel,
	KINDS,
	type SuggestKind,
	suggestStyle,
} from './suggest.model.ts';
import { suggestLook } from './suggest-look.ts';
import { suggestNow } from './suggest-now.ts';
import styles from './Suggest.module.css';

/** What an editor offers, with what the rows of the app say of it. */
export interface Offered extends Completion {
	about?: string;
	kind?: SuggestKind;
	origin?: string;
	sign?: string;
}

/** What the grammars call each thing, as a kind of the app. */
const TYPES: Readonly<Record<string, SuggestKind>> = {
	class: 'type',
	constant: 'variable',
	enum: 'type',
	function: 'function',
	interface: 'type',
	keyword: 'word',
	method: 'function',
	namespace: 'schema',
	property: 'column',
	text: 'word',
	type: 'type',
	value: 'value',
	variable: 'variable',
};

/** The kind of something offered. */
export const kindOf = ({ kind, type }: Offered): SuggestKind =>
	kind ??
	(type && type in KINDS
		? (type as SuggestKind)
		: (TYPES[type ?? ''] ?? 'value'));

const element = (className: string, text = '') => {
	const made = document.createElement('span');

	made.className = className;
	made.textContent = text;

	return made;
};

const drawKind = (option: Completion) => {
	const kind = kindOf(option);
	const [icon, tone] = KINDS[kind];
	const made = element(styles.kind);

	made.dataset.kind = kind;
	made.dataset.tone = tone;
	made.append(iconElement(icon));

	return made;
};

/** Whether the person went into the list: its panel comes with that in most styles. */
let isIn = false;

/** The panel of what is chosen. */
const drawPanel = (option: Offered) => () => {
	const { about, detail, label, origin, sign } = option;

	if (!hasPanel(suggestNow().config, isIn)) return null;
	if (!about && !sign && !origin && !detail) return null;

	const made = document.createElement('div');
	const add = (tag: 'b' | 'code' | 'p', text: string | undefined) => {
		if (!text) return;

		const line = document.createElement(tag);

		line.textContent = text;
		made.append(line);
	};

	made.className = 'cm-suggest-panel';
	add('b', label);
	add('p', about);
	add('code', sign?.trim());
	add('p', origin ?? detail);

	return made;
};

/** Something offered, with what the lists of the app add to it. */
const told = (option: Offered): Offered => ({
	info: drawPanel(option),
	...option,
});

const isSnippet = ({ apply, detail }: Completion) =>
	typeof apply === 'function' && Boolean(detail);

/**
 * A source that says nothing while the settings have the lists off, unless it is asked with
 * the key, and whose options have their panel.
 *
 * @param source - what knows what fits
 *
 * @returns the source
 */
export const heeding =
	(source: CompletionSource): CompletionSource =>
	async (context) => {
		const { config } = suggestNow();

		if (config && !config.editor && !context.explicit) return null;

		const found = await source(context);

		if (!found) return null;

		const options = found.options
			.filter((one) => (config?.snippets ?? true) || !isSnippet(one))
			.map((one) => told(one));

		return options.length === 0 ? null : { ...found, options };
	};

/** The most sources a grammar has. */
const MOST = 5;

/** What the grammar of the text brings of its own, in its order. */
const fromGrammar = Array.from({ length: MOST }, (_, index) =>
	heeding((context) => {
		const source = context.state.languageDataAt<
			CompletionSource | ReadonlyArray<Completion | string>
		>('autocomplete', context.pos)[index];

		return typeof source === 'function' ? source(context) : null;
	}),
);

const isInWords = (context: CompletionContext) =>
	context.matchBefore(/[\p{L}\p{N}$_]{2,80}$/u) !== null || context.explicit;

/** What a language is written with, for one whose grammar offers nothing. */
const fromLanguage =
	(language: LanguageId | undefined): CompletionSource =>
	(context) => {
		const word = context.matchBefore(/[\p{L}$_][\p{L}\p{N}$_]{0,80}$/u);

		if ((!word && !context.explicit) || !language) return null;

		const { config, texts } = suggestNow();
		const words = (KEYWORDS[language] ?? '').split(' ').filter(Boolean);
		const blocks =
			config?.snippets === false ? [] : (SNIPPETS[language] ?? []);

		if (words.length + blocks.length === 0) return null;

		return {
			from: word?.from ?? context.pos,
			options: [
				...blocks.map(([label, template, about]): Offered => ({
					...snippetCompletion(template, { label }),
					about,
					kind: 'snippet',
					origin: texts?.from.snippet,
				})),
				...words.map((label): Offered => ({
					kind: 'word',
					label,
					origin: texts?.from.language,
				})),
			],
			validFor: /^[\p{L}\p{N}$_]*$/u,
		};
	};

/** The words the text already has. */
const fromText =
	(language: LanguageId | undefined): CompletionSource =>
	async (context) => {
		const { config, texts } = suggestNow();

		if (config?.words === false || !isInWords(context)) return null;

		const found = (await completeAnyWord(context)) as CompletionResult | null;
		const known = new Set(
			((language && KEYWORDS[language]) ?? '').split(' '),
		);

		return (
			found && {
				...found,
				options: found.options
					.filter(
						({ label }) =>
							label.length > 2 &&
							!known.has(label) &&
							!/^\d/u.test(label),
					)
					.map((one): Offered => ({
						...one,
						// what is known of the language goes first
						boost: -60,
						kind: 'word',
						origin: texts?.from.words,
					})),
			}
		);
	};

/**
 * How the list of an editor looks: the one of the whole app. Its rows are drawn by the
 * editor, so what they are made of is said here, with the sizes of the style in use.
 */
const look = EditorView.theme({
	'.cm-tooltip.cm-tooltip-autocomplete': {
		backgroundColor: 'var(--ui-color-popover)',
		border: '1px solid var(--ui-color-border)',
		borderRadius: 'var(--ui-radius-surface)',
		boxShadow: 'var(--ui-shadow-lg)',
		fontFamily: 'var(--ui-font-body)',
		fontSize: 'var(--ui-font-size-13)',
		overflow: 'visible',
	},
	'.cm-tooltip.cm-tooltip-autocomplete .cm-completionDetail': {
		display: 'none',
	},
	'.cm-tooltip.cm-tooltip-autocomplete .cm-completionLabel': {
		fontFamily: 'var(--ui-font-mono)',
	},
	'.cm-tooltip.cm-tooltip-autocomplete .cm-completionMatchedText': {
		color: 'var(--ui-color-link)',
		fontWeight: '650',
		textDecoration: 'none',
	},
	'.cm-tooltip.cm-tooltip-autocomplete::after': {
		borderBlockStart: '1px solid var(--ui-color-line-soft)',
		color: 'var(--ui-color-muted-foreground)',
		content: 'var(--app-suggest-keys, "")',
		display: 'block',
		fontSize: 'var(--ui-font-size-12)',
		padding: 'var(--ui-space-4) var(--ui-space-12)',
		whiteSpace: 'pre',
	},
	'.cm-tooltip.cm-tooltip-autocomplete > ul': {
		fontFamily: 'inherit',
		maxHeight: '17rem',
		maxWidth: 'min(var(--app-suggest-wide), 94vw)',
		minWidth: 'min(var(--app-suggest-wide), 94vw)',
		overscrollBehavior: 'contain',
		padding: 'var(--ui-space-4)',
		scrollbarWidth: 'thin',
	},
	'.cm-tooltip.cm-tooltip-autocomplete > ul > li': {
		alignContent: 'center',
		alignItems: 'center',
		borderRadius: 'var(--ui-radius-control)',
		columnGap: 'var(--ui-space-10)',
		display: 'grid',
		gridTemplateColumns:
			'auto minmax(0, max-content) minmax(0, 1fr) minmax(0, auto)',
		lineHeight: '1.4',
		minHeight: 'var(--app-suggest-row)',
		padding: '0 var(--ui-space-8)',
	},
	'.cm-tooltip.cm-tooltip-autocomplete > ul > li[aria-selected]': {
		backgroundColor:
			'color-mix(in srgb, var(--ui-color-control-checked) 18%, transparent)',
		color: 'var(--ui-color-foreground)',
	},
	'.cm-tooltip.cm-completionInfo': {
		backgroundColor: 'var(--ui-color-popover)',
		border: '1px solid var(--ui-color-border)',
		borderRadius: 'var(--ui-radius-surface)',
		boxShadow: 'var(--ui-shadow-lg)',
		margin: '-1px var(--ui-space-6)',
		padding: 'var(--ui-space-10) var(--ui-space-12)',
	},
	'.cm-suggest-panel': {
		display: 'grid',
		fontFamily: 'var(--ui-font-body)',
		fontSize: 'var(--ui-font-size-13)',
		gap: 'var(--ui-space-4)',
		maxWidth: '15rem',
		overflowWrap: 'anywhere',
	},
	'.cm-suggest-panel > code': {
		backgroundColor: 'var(--ui-color-hover)',
		borderRadius: 'var(--ui-radius-control)',
		fontFamily: 'var(--ui-font-mono)',
		fontSize: 'var(--ui-font-size-12)',
		padding: 'var(--ui-space-4) var(--ui-space-8)',
	},
	'.cm-suggest-panel > p': {
		color: 'var(--ui-color-muted-foreground)',
		margin: '0',
	},
});

/**
 * The list of an editor, as the ones of the whole app.
 *
 * @param sources - what knows what fits, instead of the grammar of the text
 *
 * @returns the extension
 */
export const suggestList = (sources: readonly CompletionSource[]): Extension => [
	look,
	// over whatever is around the editor, which cuts what is inside of it
	tooltips({ parent: document.body, position: 'fixed' }),
	Prec.highest(
		EditorView.domEventHandlers({
			keydown: ({ key }) => {
				isIn = key === 'ArrowDown' || key === 'ArrowUp';
			},
		}),
	),
	Prec.high(
		keymap.of([
			{ key: 'Tab', run: acceptCompletion },
			{
				key: 'Escape',
				run: (view) => {
					const isShown = currentCompletions(view.state).length > 0;

					// one with nothing to show is closed too, and the key goes on
					return closeCompletion(view) && isShown;
				},
			},
			...completionKeymap.filter(({ key }) => key !== 'Escape'),
			{ key: 'Ctrl-n', run: moveCompletionSelection(true) },
			{ key: 'Ctrl-p', run: moveCompletionSelection(false) },
		]),
	),
	autocompletion({
		addToOptions: [
			{ position: 20, render: drawKind },
			{
				position: 60,
				render: ({ sign }: Offered) =>
					element(`${styles.name} ${styles.sign}`, sign),
			},
			{
				position: 85,
				render: ({ detail, origin }: Offered) =>
					element(styles.origin, origin ?? detail),
			},
			{
				position: 90,
				render: ({ about }: Offered) =>
					about ? element(styles.about, about) : null,
			},
		],
		defaultKeymap: false,
		icons: false,
		maxRenderedOptions: 80,
		override: [...sources],
		tooltipClass: () => {
			const { config } = suggestNow();

			return `${suggestLook(config)} cm-suggest-${suggestStyle(config?.style)}`;
		},
	}),
];

/**
 * What an editor of code offers: what its grammar knows, the words and the blocks of its
 * language, and the words that are already in it.
 *
 * @param language - what the text is written in
 * @param own - other sources, before those
 *
 * @returns the extension
 */
export const codeSuggestions = (
	language: LanguageId | undefined,
	own: readonly CompletionSource[] = [],
): Extension =>
	suggestList([
		...own.map((source) => heeding(source)),
		...fromGrammar,
		heeding(fromLanguage(language)),
		heeding(fromText(language)),
	]);
