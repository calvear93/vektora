import { appKeys } from '../../shortcuts/app-keys.extension.ts';
import {
	closeCompletion,
	closeBrackets,
	closeBracketsKeymap,
	type CompletionContext,
	type CompletionResult,
} from '@codemirror/autocomplete';
import {
	defaultKeymap,
	history,
	historyKeymap,
	indentWithTab,
} from '@codemirror/commands';
import { javascript } from '@codemirror/lang-javascript';
import {
	MSSQL,
	MySQL,
	PostgreSQL,
	sql,
	type SQLDialect,
	type SQLNamespace,
	SQLite,
	StandardSQL,
} from '@codemirror/lang-sql';
import { bracketMatching } from '@codemirror/language';
import {
	highlightSelectionMatches,
	search,
	searchKeymap,
} from '@codemirror/search';
import { Compartment, EditorState, type Extension } from '@codemirror/state';
import {
	drawSelection,
	EditorView,
	highlightActiveLine,
	keymap,
	lineNumbers,
	placeholder,
} from '@codemirror/view';
import { useAtomValue } from 'jotai';
import {
	type RefObject,
	useEffect,
	useEffectEvent,
	useImperativeHandle,
	useRef,
} from 'react';
import { type DbEngine, type DbTableColumns } from '../../../ipc/ipc.model.ts';
import { type TextAction } from '../../shortcuts/text-actions.ts';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import { configAtom } from '../../../store/config.store.ts';
import { textActions } from '../../viewers/code/editor-actions.extension.ts';
import {
	type EditorPress,
	tellEditor,
} from '../../viewers/code/editor-in-use.ts';
import { editorMenu } from '../../viewers/code/editor-menu.ts';
import { useChangeText } from '../../viewers/code/text-tools.hook.ts';
import { codeTheme } from '../../viewers/code/code.theme.ts';
import {
	codeSuggestions,
	heeding,
	type Offered,
	suggestList,
} from '../../suggest/suggest.extension.ts';
import { suggestNow } from '../../suggest/suggest-now.ts';
import { ENGINES, quoted } from '../engines.ts';
import { joinsAt } from './joins.model.ts';
import { sqlNames, wordsFor } from './names.model.ts';
import styles from './QueryPane.module.css';

/** A text with the ends of line of the editor: with others, its length is not the same. */
const lined = (text: string) => text.replaceAll(/\r\n?/gu, '\n');

/** What an editor has now, and what can be done to it from around it. */
export interface QueryEditorHandle {
	/** Has the keyboard again. */
	focus: () => void;
	/** The text, and the part of it that is chosen; both ends are one with none. */
	read: () => { from: number; text: string; to: number };
	/** Goes to a place, from 1. */
	show: (line: number, column: number) => void;
	/**
	 * Puts another text in the place of the one there was; it can be undone. A quiet one
	 * leaves the keyboard where it is.
	 */
	write: (text: string, options?: { isQuiet?: boolean }) => void;
}

export interface QueryEditorProps {
	engine: DbEngine;
	handle: RefObject<QueryEditorHandle | null>;
	label: string;
	names: readonly DbTableColumns[];
	/** Said while nothing is written. */
	hint: string;
	/** The text it opens with. */
	text: string;
	/** Whether it has the keyboard as soon as it is there. */
	isFocused?: boolean;
	onChange: (text: string) => void;
	/** Asked with the keys: the statement of the cursor, or all of them. */
	onRun: (isAll: boolean) => void;
	onStop: () => void;
}

const DIALECTS: Readonly<Partial<Record<DbEngine, SQLDialect>>> = {
	mysql: MySQL,
	postgres: PostgreSQL,
	sqlite: SQLite,
	sqlserver: MSSQL,
};

/** What completes what is written for what is not SQL. */
const wordsSource =
	(engine: 'mongodb' | 'redis', names: readonly DbTableColumns[]) =>
	(context: CompletionContext): CompletionResult | null => {
		const line = context.state.doc.lineAt(context.pos);
		const found = wordsFor(
			engine,
			line.text.slice(0, context.pos - line.from),
			names,
		);

		return (
			(found && {
				from: context.pos - found.typed,
				options: found.options.map((label): Offered => ({
					kind:
						engine === 'redis'
							? 'command'
							: /\W/u.test(label)
								? 'function'
								: 'column',
					label,
				})),
			}) ??
			null
		);
	};

/** The tables that go with the ones of the statement, by their keys. */
const joinsSource =
	(names: readonly DbTableColumns[], write: (name: string) => string) =>
	({ pos, state }: CompletionContext): CompletionResult | null => {
		const text = state.sliceDoc(Math.max(pos - 4000, 0), pos);
		const found = joinsAt(
			// only of the statement of the cursor
			text.slice(text.lastIndexOf(';') + 1),
			names,
			write,
		);

		return found && found.offers.length > 0
			? {
					from: pos - found.typed,
					options: found.offers.map(
						({ insert, label, on }): Offered => ({
							about: suggestNow().texts?.from.join,
							apply: insert,
							boost: 90,
							kind: 'join',
							label,
							sign: label === on ? undefined : `ON ${on}`,
						}),
					),
				}
			: null;
	};

/** The grammar of an engine, and what it completes with. */
const languageFor = (
	engine: DbEngine,
	names: readonly DbTableColumns[],
): Extension => {
	if (engine === 'mongodb' || engine === 'redis')
		return [
			engine === 'mongodb' ? javascript() : [],
			suggestList([heeding(wordsSource(engine, names))]),
		];

	const { quotes } = ENGINES[engine];
	// a name with other letters needs its quotes, and in some engines capitals do
	const isPlain =
		engine === 'postgres' ? /^[_a-z][\d_a-z]*$/u : /^[a-z_]\w*$/iu;
	const write = (name: string) =>
		isPlain.test(name) ? name : quoted(name, quotes);

	return [
		sql({
			dialect: DIALECTS[engine] ?? StandardSQL,
			schema: sqlNames(
				names,
				suggestNow().texts?.from,
				write,
			) as SQLNamespace,
			upperCaseKeywords: true,
		}),
		codeSuggestions(undefined, [joinsSource(names, write)]),
	];
};

/**
 * Where statements are written: coloured by the words of the engine, and completed with
 * the names of the database. Ctrl+Enter runs the one of the cursor.
 *
 * @param props - query editor props
 *
 * @returns query editor
 */
export const QueryEditor = ({
	engine,
	handle,
	hint,
	isFocused = false,
	label,
	names,
	onChange,
	onRun,
	onStop,
	text,
}: QueryEditorProps) => {
	const host = useRef<HTMLDivElement>(null);
	const editor = useRef<EditorView>(null);
	const language = useRef(new Compartment());
	const changeNow = useChangeText();
	const { keyboard, pane, viewers } = useAppTexts();
	const keys = useAtomValue(configAtom)?.keybindings;
	const latest = useRef({ changeNow, onChange, onRun, onStop });
	const first = useRef({ engine, hint, isFocused, label, names, text });

	useEffect(() => {
		latest.current = { changeNow, onChange, onRun, onStop };
	});

	useEffect(() => {
		const begin = first.current;
		const text = lined(begin.text);
		const view = new EditorView({
			parent: host.current!,
			state: EditorState.create({
				doc: text,
				extensions: [
					appKeys(),
					textActions((editing, action) =>
						latest.current.changeNow(editing, action),
					),
					keymap.of([
						{
							key: 'Mod-Enter',
							run: (editing) => {
								closeCompletion(editing);
								latest.current.onRun(false);

								return true;
							},
							shift: (editing) => {
								closeCompletion(editing);
								latest.current.onRun(true);

								return true;
							},
						},
						{
							key: 'Mod-.',
							run: () => {
								latest.current.onStop();

								return true;
							},
						},
						...closeBracketsKeymap,
						...defaultKeymap,
						...historyKeymap,
						...searchKeymap,
						indentWithTab,
					]),
					lineNumbers(),
					history(),
					drawSelection(),
					bracketMatching(),
					closeBrackets(),
					highlightActiveLine(),
					highlightSelectionMatches(),
					search({ top: true }),
					placeholder(begin.hint),
					EditorView.lineWrapping,
					EditorView.contentAttributes.of({
						'aria-label': begin.label,
					}),
					EditorView.updateListener.of((update) => {
						if (update.docChanged)
							latest.current.onChange(
								update.state.doc.toString(),
							);
					}),
					codeTheme,
					language.current.of(languageFor(begin.engine, begin.names)),
				],
				// the end of what it opens with is where one goes on
				selection: { anchor: text.length },
			}),
		});

		editor.current = view;
		if (begin.isFocused) view.focus();

		return () => {
			editor.current = null;
			view.destroy();
		};
		// the editor is made once: what changes after reaches it below
	}, []);

	const menuAt = useEffectEvent(({ clientX: x, clientY: y }: EditorPress) => {
		const view = editor.current;

		if (!view) return;

		const at = view.posAtCoords({ x, y });
		const { from, to } = view.state.selection.main;

		// out of what is chosen, it is about where it was pressed
		if (at !== null && (at < from || at > to))
			view.dispatch({ selection: { anchor: at } });
		view.focus();

		// the shortcuts it does not answer to are not told
		const own = Object.entries(keys ?? {}).filter(([name]) =>
			name.startsWith('text'),
		);

		return editorMenu(view, {
			anchorWords: [],
			keys: Object.fromEntries(own),
			onSort: () => undefined,
			onText: (action) => changeNow(view, action),
			path: `query.${ENGINES[engine].extension}`,
			texts: { keyboard, pane, tools: viewers.tools },
		});
	});
	const changeText = useEffectEvent((action: TextAction) => {
		if (editor.current) changeNow(editor.current, action);
	});

	// the palette and the menu of the pane act on it
	useEffect(() => {
		if (!host.current) return;

		return tellEditor(host.current, {
			canEdit: () => true,
			change: (action) => changeText(action),
			isJson: () => false,
			menu: (press) => menuAt(press),
			sortKeys: () => undefined,
		});
	}, []);

	useImperativeHandle(
		handle,
		(): QueryEditorHandle => ({
			focus: () => editor.current?.focus(),
			read: () => {
				const { doc, selection } = editor.current!.state;
				const { from, to } = selection.main;

				return { from, text: doc.toString(), to };
			},
			show: (line, column) => {
				const view = editor.current!;
				const at = view.state.doc.line(
					Math.min(Math.max(line, 1), view.state.doc.lines),
				);

				view.dispatch({
					scrollIntoView: true,
					selection: {
						anchor: Math.min(
							at.from + Math.max(column, 1) - 1,
							at.to,
						),
					},
				});
				view.focus();
			},
			write: (now, { isQuiet = false } = {}) => {
				const view = editor.current!;
				const text = lined(now);

				view.dispatch({
					changes: {
						from: 0,
						insert: text,
						to: view.state.doc.length,
					},
					selection: { anchor: text.length },
				});
				if (!isQuiet) view.focus();
			},
		}),
		[],
	);

	useEffect(() => {
		const view = host.current && EditorView.findFromDOM(host.current);

		view?.dispatch({
			effects: language.current.reconfigure(languageFor(engine, names)),
		});
	}, [engine, names]);

	return <div className={styles.editor} data-query-editor ref={host} />;
};
