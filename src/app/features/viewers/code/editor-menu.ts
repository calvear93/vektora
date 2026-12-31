import { selectAll } from '@codemirror/commands';
import { type EditorView } from '@codemirror/view';
import { createElement } from 'react';
import { type AppTexts } from '../../../i18n/en.ts';
import { type EditorConfig } from '../../../ipc/ipc.model.ts';
import { MENU_ICONS } from '../../menus/menu-icons.ts';
import { type MenuItem } from '../../menus/menu.model.ts';
import { shortcutLabel } from '../../shortcuts/keybindings.ts';
import { languageOf } from '../language.model.ts';
import { type Anchor, anchorsIn } from './anchors.extension.ts';
import { duplicate } from './editor-actions.extension.ts';
import { surround } from './editor-tools.ts';
import { textItem, type TextMenuOf } from './text-menu.ts';
import { surroundings, type SurroundWith } from './surround.model.ts';
import styles from './CodeViewer.module.css';

/** How many of the words of a file a menu lists: more is not a menu. */
const LISTED = 60;

/** How much of what is said after a word a menu shows. */
const SAID = 60;

/** What the menu of an editor is made of. */
export interface EditorMenuOf {
	/** The words that are looked for in the comments. */
	anchorWords: readonly string[];
	/** The path of the file: its language says what can be done. */
	path: string;
	texts: Pick<AppTexts, 'keyboard' | 'pane'> & {
		tools: AppTexts['viewers']['tools'];
	};
	/** What git says of the file, that can be shown or not; nothing for one not in it. */
	git?: Pick<EditorConfig, 'authorColumn' | 'inlineChanges'> & {
		turn: (name: 'authorColumn' | 'inlineChanges') => void;
	};
	keys?: Partial<Record<string, string>>;
	onFormat?: () => void;
	onSort: () => void;
	onText: TextMenuOf['onText'];
	/** What can be done with the word that is wrong where the menu is of. */
	spelling?: readonly MenuItem[];
	/** Tries the expression that is chosen; not there without one. */
	onTryRegex?: () => void;
}

/** What a way to put a text in something is called in the texts. */
const NAMES = {
	'"': 'double',
	"'": 'single',
	'(': 'round',
	'[': 'square',
	'`': 'back',
	if: 'if',
	tag: 'tag',
	try: 'try',
	'{': 'curly',
} as const satisfies Record<
	SurroundWith,
	keyof AppTexts['viewers']['tools']['ways']
>;

/** What each looks like, in the place of an icon. */
const SIGNS: Readonly<Record<SurroundWith, string>> = {
	'"': '""',
	"'": "''",
	'(': '()',
	'[': '[]',
	'`': '``',
	if: 'if',
	tag: '<>',
	try: 'try',
	'{': '{}',
};

/**
 * What a text can be put in, as the entries of a menu.
 *
 * @param view - the editor
 * @param of - what the menu is made of
 *
 * @returns the entries
 */
export const surroundItems = (
	view: EditorView,
	{ path, texts }: Pick<EditorMenuOf, 'path' | 'texts'>,
) =>
	surroundings(languageOf(path)).map((by) => ({
		id: `surround-${NAMES[by]}`,
		leading: createElement('span', { className: styles.way }, SIGNS[by]),
		label: texts.tools.ways[NAMES[by]],
		onSelect: () => {
			surround(view, by, path);
			view.focus();
		},
	}));

const goTo = (view: EditorView, { from, word }: Anchor) => {
	view.dispatch({
		scrollIntoView: true,
		selection: { anchor: from, head: from + word.length },
	});
	view.focus();
};

const labelOf = ({ said, word }: Anchor) => {
	const shown = said.length > SAID ? `${said.slice(0, SAID)}…` : said;

	return `${word} ${shown}`.trim();
};

/**
 * The words left in the comments of a file, as the entries of a menu that goes to each.
 *
 * @param view - the editor
 * @param of - what the menu is made of
 *
 * @returns the entries; none for a file with no such words
 */
export const anchorItems = (
	view: EditorView,
	{ anchorWords }: Pick<EditorMenuOf, 'anchorWords'>,
) =>
	anchorsIn(view.state, anchorWords)
		.slice(0, LISTED)
		.map((anchor) => ({
			id: `anchor-${anchor.from}`,
			hint: String(anchor.line),
			icon: MENU_ICONS.anchors,
			label: labelOf(anchor),
			onSelect: () => goTo(view, anchor),
		}));

/**
 * The menu of the right click in an editor: what every field has, and what can be done to
 * code.
 *
 * @param view - the editor
 * @param of - what it is made of
 *
 * @returns its entries
 */
export const editorMenu = (view: EditorView, of: EditorMenuOf): MenuItem[] => {
	const { git, keys, onFormat, onSort, onTryRegex, path, texts } = of;
	const { readOnly, selection } = view.state;
	const canEdit = !readOnly;
	const isEmpty = selection.main.empty;
	const hint = (action: string) => shortcutLabel(keys?.[action]);
	// the editor does it by itself, the whole line where nothing is chosen
	const clipboard = (what: 'copy' | 'cut') => () => {
		view.focus();
		document.execCommand(what);
	};
	const paste = async () => {
		const text = await navigator.clipboard.readText().catch(() => '');

		view.focus();
		if (text)
			view.dispatch(
				view.state.replaceSelection(text.replaceAll('\r\n', '\n')),
				{ scrollIntoView: true, userEvent: 'input.paste' },
			);
	};
	const listed = anchorItems(view, of);

	return [
		...(of.spelling?.length
			? ([...of.spelling, { type: 'separator' }] satisfies MenuItem[])
			: []),
		...(canEdit
			? ([
					{
						id: 'cut',
						hint: shortcutLabel('mod+x'),
						icon: MENU_ICONS.cut,
						label: texts.tools.cut,
						onSelect: clipboard('cut'),
					},
				] satisfies MenuItem[])
			: []),
		{
			id: 'copy',
			disabled: !canEdit && isEmpty,
			hint: shortcutLabel('mod+c'),
			icon: MENU_ICONS.copy,
			label: texts.pane.copy,
			onSelect: clipboard('copy'),
		},
		...(canEdit
			? ([
					{
						id: 'paste',
						hint: shortcutLabel('mod+v'),
						icon: MENU_ICONS.paste,
						label: texts.pane.paste,
						onSelect: () => void paste(),
					},
				] satisfies MenuItem[])
			: []),
		{
			id: 'select-all',
			hint: shortcutLabel('mod+a'),
			icon: MENU_ICONS.selectAll,
			label: texts.pane.selectAll,
			onSelect: () => {
				selectAll(view);
				view.focus();
			},
		},
		...(onTryRegex
			? ([
					{ type: 'separator' },
					{
						id: 'regex',
						icon: MENU_ICONS.regex,
						label: texts.tools.tryRegex,
						onSelect: onTryRegex,
					},
				] satisfies MenuItem[])
			: []),
		...(canEdit
			? ([
					{ type: 'separator' },
					{
						id: 'duplicate',
						hint: hint('duplicate'),
						icon: MENU_ICONS.duplicate,
						label: texts.keyboard.actions.duplicate,
						onSelect: () => {
							duplicate(view);
							view.focus();
						},
					},
					...(onFormat
						? ([
								{
									id: 'format',
									hint: hint('formatHere'),
									icon: MENU_ICONS.format,
									label: texts.tools.format,
									onSelect: onFormat,
								},
							] satisfies MenuItem[])
						: []),
					{
						type: 'submenu',
						icon: MENU_ICONS.surround,
						items: surroundItems(view, of),
						label: texts.tools.surround,
					},
					textItem(of),
					...(languageOf(path) === 'json'
						? ([
								{
									id: 'sort-keys',
									icon: MENU_ICONS.sortKeys,
									label: texts.tools.sortKeys,
									onSelect: onSort,
								},
							] satisfies MenuItem[])
						: []),
				] satisfies MenuItem[])
			: []),
		...(git || listed.length > 0
			? ([{ type: 'separator' }] satisfies MenuItem[])
			: []),
		...(listed.length > 0
			? ([
					{
						type: 'submenu',
						icon: MENU_ICONS.anchors,
						items: listed,
						label: texts.tools.anchors,
					},
				] satisfies MenuItem[])
			: []),
		...(git
			? ([
					{
						id: 'changes',
						checked: git.inlineChanges,
						hint: hint('toggleChanges'),
						icon: MENU_ICONS.changes,
						label: texts.keyboard.actions.toggleChanges,
						onSelect: () => git.turn('inlineChanges'),
					},
					{
						id: 'authors',
						checked: git.authorColumn,
						hint: hint('toggleAuthors'),
						icon: MENU_ICONS.authors,
						label: texts.keyboard.actions.toggleAuthors,
						onSelect: () => git.turn('authorColumn'),
					},
				] satisfies MenuItem[])
			: []),
	];
};
