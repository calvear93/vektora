import {
	type CompletionContext,
	type CompletionResult,
} from '@codemirror/autocomplete';
import { type Extension, type Range } from '@codemirror/state';
import {
	Decoration,
	type DecorationSet,
	EditorView,
	hoverTooltip,
	ViewPlugin,
	type ViewUpdate,
} from '@codemirror/view';
import { type Offered, suggestList } from '../../suggest/suggest.extension.ts';
import {
	lookUp,
	optionsFor,
	type TemplateContext,
	type TemplateOption,
} from '../http/template.model.ts';

/*
 * The names of a request in an editor: coloured by what they are, told when pointed at,
 * and offered as they are typed after `{{` or `[[`.
 */

const NAMES = /\{\{(?<name>[^\n{}]*)\}\}/gu;
const TYPED = /(?:\{\{|\[\[)(?<typed>[^\n[\]{}]*)$/u;

/** How the names are told, and what tells of them. */
const namesLook = EditorView.theme({
	'.cm-template': { borderRadius: '3px', padding: '1px 0' },
	'.cm-template-tip > span': { color: 'var(--ui-color-muted-foreground)' },
	'.cm-template-known': {
		color: 'var(--ui-color-info-text)',
		backgroundColor:
			'color-mix(in srgb, var(--ui-color-info-base) 16%, transparent)',
	},
	'.cm-template-secret': {
		color: 'var(--ui-color-warning-text)',
		backgroundColor:
			'color-mix(in srgb, var(--ui-color-warning-base) 18%, transparent)',
	},
	'.cm-template-tip': {
		display: 'grid',
		gap: 'var(--ui-space-2)',
		maxWidth: '26rem',
		overflowWrap: 'anywhere',
		padding: 'var(--ui-space-8) var(--ui-space-12)',
	},
	'.cm-template-tip > button': {
		background: 'transparent',
		border: '0',
		color: 'var(--ui-color-link)',
		font: 'inherit',
		padding: '0',
		textAlign: 'start',
	},
	'.cm-template-unknown': {
		color: 'var(--ui-color-danger-text)',
		textDecoration: 'underline wavy',
		textDecorationSkipInk: 'none',
	},
	'.cm-tooltip': {
		backgroundColor: 'var(--ui-color-popover, var(--ui-color-card))',
		border: '1px solid var(--ui-color-line)',
		borderRadius: 'var(--ui-radius-base)',
		boxShadow: 'var(--ui-shadow-popover, 0 8px 24px rgb(0 0 0 / 22%))',
		color: 'var(--ui-color-foreground)',
		fontSize: 'var(--ui-font-size-12)',
		overflow: 'hidden',
	},
});

const namesIn = (view: EditorView, context: TemplateContext): DecorationSet => {
	const marks: Range<Decoration>[] = [];

	for (const { from, to } of view.visibleRanges)
		for (const match of view.state.sliceDoc(from, to).matchAll(NAMES)) {
			const start = from + match.index;

			marks.push(
				Decoration.mark({
					class: `cm-template cm-template-${lookUp(match.groups?.name ?? '', context).kind}`,
				}).range(start, start + match[0].length),
			);
		}

	return Decoration.set(marks);
};

const colours = (context: TemplateContext) =>
	ViewPlugin.define(
		(view) => ({
			marks: namesIn(view, context),
			update(update: ViewUpdate) {
				if (update.docChanged || update.viewportChanged)
					this.marks = namesIn(update.view, context);
			},
		}),
		{ decorations: ({ marks }) => marks },
	);

const tip = (context: TemplateContext) =>
	hoverTooltip((view, at) => {
		const line = view.state.doc.lineAt(at);

		for (const match of line.text.matchAll(NAMES)) {
			const from = line.from + match.index;
			const to = from + match[0].length;

			if (at < from || at > to) continue;

			return {
				above: true,
				end: to,
				pos: from,
				create: () => {
					const dom = document.createElement('div');
					const said = lookUp(match.groups?.name ?? '', context);
					const add = (
						tag: 'button' | 'span' | 'strong',
						text: string,
					) => {
						const element = document.createElement(tag);

						element.textContent = text;
						dom.append(element);

						return element;
					};

					dom.className = 'cm-template-tip';

					if (said.kind !== 'unknown') add('strong', said.title);
					add('span', said.detail);

					if (
						said.kind === 'unknown' &&
						context.onCreate &&
						/^[\w\-.]+$/u.test(said.name)
					) {
						const button = add(
							'button',
							said.isSecret
								? context.texts.createSecret(said.name)
								: context.texts.create(said.name),
						) as HTMLButtonElement;

						button.type = 'button';
						button.addEventListener('click', () =>
							context.onCreate?.(said.name, said.isSecret),
						);
					}

					return { dom };
				},
			};
		}

		return null;
	});

/** Writes an option over what was typed, with the braces that were already there. */
const write = (
	view: EditorView,
	option: TemplateOption,
	context: TemplateContext,
	from: number,
	to: number,
) => {
	const after = view.state.sliceDoc(to, to + 2);
	const end = to + (/^(?:\}\}|\]\]|\}|\])/u.exec(after)?.[0].length ?? 0);
	const insert =
		option.insert ??
		(option.create?.isSecret
			? `{{secret:${option.create.name.toUpperCase().replaceAll(/[^0-9A-Z]+/gu, '_')}}}`
			: `{{${option.create?.name ?? ''}}}`);

	view.dispatch({
		changes: { from, insert, to: end },
		userEvent: 'input.complete',
		// a path of an answer is still to be written
		selection: {
			anchor: from + insert.length - (option.kind === 'answer' ? 2 : 0),
		},
	});

	if (option.create)
		context.onCreate?.(
			option.create.isSecret
				? insert.slice('{{secret:'.length, -2)
				: option.create.name,
			option.create.isSecret,
		);
};

const complete =
	(context: TemplateContext, words: readonly string[]) =>
	(state: CompletionContext): CompletionResult | null => {
		const line = state.state.doc.lineAt(state.pos);
		const before = line.text.slice(0, state.pos - line.from);
		const typed = TYPED.exec(before);

		if (typed) {
			const from = line.from + typed.index;

			return {
				filter: false,
				from,
				options: optionsFor(typed.groups?.typed ?? '', context).map(
					(option): Offered => ({
						label: option.label,
						kind: option.create ? 'snippet' : 'variable',
						origin: option.detail,
						apply: (view, _completion, start, to) =>
							write(view, option, context, start, to),
					}),
				),
			};
		}

		// a field with words of its own: the names of the headers there are
		if (words.length === 0 || (before === '' && !state.explicit))
			return null;

		return {
			filter: false,
			from: line.from,
			to: line.to,
			options: words
				.filter(
					(word) =>
						word.toLowerCase().includes(before.toLowerCase()) &&
						word !== before,
				)
				.map((label): Offered => ({ kind: 'word', label })),
		};
	};

/**
 * What an editor needs to know the names of a request.
 *
 * @param context - what may be named
 * @param words - other words to offer, for a field that takes one
 *
 * @returns the extension
 */
export const templateExtension = (
	context: TemplateContext,
	words: readonly string[] = [],
): Extension => [
	namesLook,
	colours(context),
	tip(context),
	suggestList([complete(context, words)]),
];
