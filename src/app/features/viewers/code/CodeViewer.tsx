import { appKeys } from '../../shortcuts/app-keys.extension.ts';
import {
	defaultKeymap,
	history,
	historyField,
	historyKeymap,
	indentWithTab,
} from '@codemirror/commands';
import {
	bracketMatching,
	foldGutter,
	foldKeymap,
	foldState,
	indentOnInput,
} from '@codemirror/language';
import {
	highlightSelectionMatches,
	search,
	searchKeymap,
} from '@codemirror/search';
import {
	Annotation,
	Compartment,
	EditorState,
	type StateEffect,
} from '@codemirror/state';
import {
	drawSelection,
	EditorView,
	highlightActiveLine,
	highlightActiveLineGutter,
	highlightSpecialChars,
	keymap,
	lineNumbers,
} from '@codemirror/view';
import { useAtomValue, useSetAtom } from 'jotai';
import {
	type CSSProperties,
	type MouseEvent,
	type ReactNode,
	useEffect,
	useEffectEvent,
	useLayoutEffect,
	useRef,
	useState,
} from 'react';
import { createPortal } from 'react-dom';
import { toast } from '#libs/ui-core';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import {
	configOf,
	draftOf,
	updateConfigAtom,
} from '../../../store/config.store.ts';
import { showMenu } from '../../menus/menu.model.ts';
import { type BlamePart } from '../../git/git.model.ts';
import { changesBetween } from '../../diff-engine/changes.model.ts';
import { EDITOR_CURSOR, type EditorCursor } from '../cursor.event.ts';
import { type TemplateContext } from '../http/template.model.ts';
import {
	type LanguageId,
	languageOf,
	loadLanguage,
	viewOf,
} from '../language.model.ts';
import { codeSuggestions } from '../../suggest/suggest.extension.ts';
import { loadAids } from '../languages/language-aids.ts';
import { languageChoicesAtom } from '../languages/language-choice.ts';
import { followScroll } from '../scroll.event.ts';
import { anchors } from './anchors.extension.ts';
import {
	type AuthorCard,
	blameAuthors,
	type BlameOptions,
	setBlame,
} from './blame.extension.ts';
import { type TextBlame } from './blame.model.ts';
import {
	changeGutter,
	type ChangeLabels,
	changesOf,
	type EditorChanges,
	goToChange,
	setBase,
	stagedBy,
} from './change-gutter.extension.ts';
import { changeMap } from './change-map.extension.ts';
import { codeTheme } from './code.theme.ts';
import { colorSwatches } from './color-swatches.extension.ts';
import { editorActions, textActions } from './editor-actions.extension.ts';
import { editorAt, type EditorPress, tellEditor } from './editor-in-use.ts';
import {
	anchorItems,
	editorMenu,
	type EditorMenuOf,
	surroundItems,
} from './editor-menu.ts';
import { sortKeys } from './editor-tools.ts';
import { useChangeText } from './text-tools.hook.ts';
import { indentGuides } from './indent-guides.extension.ts';
import { wrapIndent } from './wrap-indent.extension.ts';
import { keepCursorLine } from './cursor-line.ts';
import { inlineChanges } from './inline-changes.extension.ts';
import { regexAt } from '../../regex/regex.literal.ts';
import { openRegexAtom } from '../../regex/regex.store.ts';
import { knownSuggestions, suggestionsOf } from '../../spelling/speller.ts';
import { spellingMarks, wrongAt } from '../../spelling/spelling.extension.ts';
import { spellingItems } from '../../spelling/spelling-menu.ts';
import { spellingPlaceOf, type Word } from '../../spelling/spelling.model.ts';
import { useSpelling } from '../../spelling/spelling.store.ts';
import { csvLooksAtom } from '../csv/csv-look.store.ts';
import { rainbowBrackets } from './rainbow-brackets.extension.ts';
import { rainbowColumns } from './rainbow-columns.extension.ts';
import { templateExtension } from './template.extension.ts';
import syntax from '../syntax.module.css';
import styles from './CodeViewer.module.css';

export interface CodeViewerProps {
	/** The path of the file: it chooses the grammar, and a new one is a new document. */
	path: string;
	/** Whether the text can only be read. */
	readOnly: boolean;
	/** The text of the file. */
	text: string;
	labels: {
		/** The name of the editor, for who cannot see it. */
		editor: string;
		/** What the marks of what changed say, where there are any. */
		changes?: ChangeLabels;
	};
	/**
	 * The text of the file as its repository has it staged: what changed since is
	 * marked beside its lines. `null` while it is not known, or for a file that has
	 * none; not given at all where no marks are wanted (a field, an answer).
	 */
	base?: string | null;
	/**
	 * Who wrote its lines, and the text that is told of; `null` while it is not known. Not
	 * given where nobody asks.
	 */
	blame?: TextBlame | null;
	/** What the authors are shown as; nothing shows without it. */
	authors?: Omit<BlameOptions, 'onCard'> & {
		hasColumn: boolean;
		isInLine: boolean;
	};
	/** Whether what was taken away is folded there. */
	foldsRemoved?: boolean;
	/** Whether what changed is shown among the lines, over the marks beside them. */
	hasInlineChanges?: boolean;
	/**
	 * A name it is kept under when it leaves the page (its pane): the next one with
	 * that name, for the same file, starts where it was left. Not kept without it.
	 */
	keepAs?: string;
	/** The last of the lines to go to, when they are several: they are selected. */
	endLine?: number;
	/** Whether the line is only pointed out: it is selected, without the keyboard. */
	isLineQuiet?: boolean;
	/**
	 * Whether what holds the text drops the empty lines around it: the ones that are
	 * being typed are not taken away from under the person.
	 */
	isTrimmed?: boolean;
	/** A line to go to, from 1: brought in sight, with the keyboard on it. */
	line?: number;
	/** What may be named in it between braces: the variables and the secrets. */
	template?: TemplateContext;
	/** Whether it is the sample of the settings: it shows what is chosen and not applied. */
	isSample?: boolean;
	/** Whether long lines go on below instead of off the side. */
	wrap?: boolean;
	/** Draws the card of the commit that wrote a line. */
	renderAuthor?: (
		part: BlamePart,
		line: number,
		close: () => void,
	) => ReactNode;
	/** Draws what is told of the changes somewhere else: how many, and the way to them. */
	renderChanges?: (changes: ShownChanges) => ReactNode;
	/** Called with the whole text each time the person changes it. */
	onChange?: (text: string) => void;
	/** Stages a text for the file: one of its changes, taken from its box. */
	onStage?: (staged: string) => void;
	/** Called once the line that was asked for is in sight. */
	onLineShown?: () => void;
	/** Called when the person asks to format the text from the editor. */
	onFormat?: () => void;
	/** Called when the person asks to save (Ctrl+S, Cmd+S). */
	onSave?: () => void;
}

/** What changed in the text on show, and how to go along it. */
export interface ShownChanges extends EditorChanges {
	go: (step: -1 | 1) => void;
}

const NONE: ShownChanges = {
	changes: [],
	go: () => undefined,
	isTooLong: false,
	open: null,
};

/** Marks a change that came from outside (the `text` prop): it is not the person's. */
const fromOutside = Annotation.define<boolean>();

/** What is kept of an editor besides its text and where its cursor is. */
const KEPT_FIELDS = { folded: foldState, history: historyField };

/** An editor that was taken off the page, as it was left. */
interface KeptEditor {
	path: string;
	/** Where it was scrolled to, as the editor tells it to one that takes its place. */
	scroll: StateEffect<unknown>;
	/** Its text, its selection, what can be undone and what is folded. */
	state: unknown;
}

/** How many are kept: past it, the one left longest ago is forgotten. */
const KEPT = 24;

/**
 * The editors that left the page, by the name they asked to be kept under: going to
 * another tab and back finds the cursor, the scroll and what can be undone where they
 * were, while the file says what it said.
 */
const keptEditors = new Map<string, KeptEditor>();

const keepEditor = (name: string, kept: KeptEditor) => {
	keptEditors.delete(name);
	keptEditors.set(name, kept);

	for (const oldest of keptEditors.keys()) {
		if (keptEditors.size <= KEPT) break;

		keptEditors.delete(oldest);
	}
};

/** The editors on the page, by their element: a check reaches one through it. */
const views = new WeakMap<Element, EditorView>();

/**
 * The editor an element holds.
 *
 * @param host - the element of a code viewer (`[data-code-viewer]`)
 *
 * @returns its editor; nothing when it holds none
 */
export const editorOf = (host: Element | null) =>
	host ? views.get(host) : undefined;

/** A text with its lines ended as they were in the file: the editor only keeps `\n`. */
const withLineEnds = (text: string, isCrlf: boolean) =>
	isCrlf ? text.replaceAll('\n', '\r\n') : text;

const mode = (readOnly: boolean) => EditorState.readOnly.of(readOnly);

const numbered = (isShown: boolean) => (isShown ? lineNumbers() : []);

const wrapping = (wrap: boolean, indent: string | undefined) =>
	wrap ? [EditorView.lineWrapping, indent === 'same' ? wrapIndent : []] : [];

const authored = (
	authors: CodeViewerProps['authors'],
	onCard: (card: AuthorCard | null) => void,
) => (authors ? blameAuthors({ ...authors, onCard }, authors) : []);

const traced = (
	hasInline: boolean,
	labels: ChangeLabels | undefined,
	foldsRemoved: boolean,
) =>
	hasInline && labels
		? inlineChanges({
				foldsRemoved,
				label: (count) => labels.lines('removed', count),
			})
		: [];

const named = (template: TemplateContext | undefined) =>
	template ? templateExtension(template) : [];

/** What helps to read the code, as the settings ask for it. */
const aided = ({
	anchorWords,
	columns,
	hasGuides,
	hasRainbow,
	hasSwatches,
	language,
}: {
	/** The words marked in the comments, split by a line; none when they are not. */
	anchorWords: string;
	/** What separates the columns of a CSV, told from its text; none when they have no colours. */
	columns: string | undefined;
	hasGuides: boolean;
	hasRainbow: boolean;
	hasSwatches: boolean;
	language: LanguageId | undefined;
}) => [
	hasRainbow ? rainbowBrackets : [],
	hasGuides ? indentGuides : [],
	hasSwatches ? colorSwatches(language) : [],
	anchorWords ? anchors(anchorWords.split('\n')) : [],
	columns === undefined ? [] : rainbowColumns(columns || undefined),
];

/** Under a place of a text, or by its corner when it is out of sight. */
const menuPlace = (view: EditorView, at: number) => {
	const box = view.dom.getBoundingClientRect();
	const place = view.coordsAtPos(at);

	return place && place.top >= box.top && place.bottom <= box.bottom
		? { clientX: place.left, clientY: place.bottom }
		: { clientX: box.left + 48, clientY: box.top + 24 };
};

/** The menu of an editor that is in no pane: a pane has its own, with the one of its editor. */
const showEditorMenu = (event: MouseEvent<HTMLDivElement>) => {
	if (event.currentTarget.closest('[data-pane-frame]')) return;

	const items = editorAt(event.target)?.menu(event);

	if (items) showMenu(event, items);
};

/**
 * The text of a file, coloured by its grammar, with line numbers, folding and search.
 * It only reads until it is told otherwise; then it is a simple editor.
 *
 * @param props - code viewer props
 *
 * @returns code viewer
 */
export const CodeViewer = ({
	authors,
	base,
	blame,
	foldsRemoved = false,
	hasInlineChanges = false,
	keepAs,
	endLine,
	isLineQuiet = false,
	isTrimmed = false,
	labels,
	line,
	onChange,
	onFormat,
	onStage,
	onLineShown,
	onSave,
	path,
	readOnly,
	renderAuthor,
	renderChanges,
	template,
	text,
	isSample = false,
	wrap = false,
}: CodeViewerProps) => {
	const config = useAtomValue(
		(isSample ? draftOf : configOf)('editor', 'keybindings'),
	);
	const own = config?.editor;
	const updateConfig = useSetAtom(updateConfigAtom);
	const openRegex = useSetAtom(openRegexAtom);
	const {
		keyboard,
		pane,
		regex,
		spelling: spellingTexts,
		viewers,
	} = useAppTexts();
	const isWrapped = wrap || own?.wrap === true;
	const wrapsAt = own?.wrapIndent;
	const hasNumbers = own?.lineNumbers ?? true;
	const tabSize = own?.tabSize ?? 4;
	const hasRainbow = own?.rainbowBrackets ?? false;
	const hasGuides = own?.indentGuides ?? false;
	const hasSwatches = own?.colorSwatches ?? false;
	// as a text: the same words are the same thing, whoever has the list
	const anchorWords = own?.anchors ? own.anchorWords.join('\n') : '';
	const separator = useAtomValue(csvLooksAtom).get(path)?.separator ?? '';
	const columns =
		own?.rainbowColumns && viewOf(path) === 'csv' ? separator : undefined;
	const grammar = languageOf(path, useAtomValue(languageChoicesAtom));
	// a file of a pane, while it can be written in: not a field, nor what is only read
	const spelledAs =
		keepAs === undefined || readOnly
			? undefined
			: spellingPlaceOf(path, grammar);
	const spelling = useSpelling(spelledAs, path);
	const [card, setCard] = useState<AuthorCard | null>(null);
	const [changes, setChanges] = useState<ShownChanges>(NONE);
	const host = useRef<HTMLDivElement>(null);
	const editor = useRef<EditorView>(null);
	const shownPath = useRef(path);
	const leftAt = useRef<StateEffect<unknown>>(undefined);
	/** Where it is to be scrolled to and is not yet. */
	const owed = useRef<StateEffect<unknown>>(undefined);
	// how the file ends its lines: kept while it has a single line, which says
	// nothing of it, so that the lines written after end as the file did
	const isCrlf = useRef(text.includes('\r\n'));
	const changeNow = useChangeText();
	const latest = useRef({
		authors,
		base,
		changeNow,
		foldsRemoved,
		hasInlineChanges,
		keepAs,
		labels,
		onChange,
		onFormat,
		onStage,
		onSave,
		path,
		readOnly,
		template,
		text,
		aids: {
			anchorWords,
			columns,
			hasGuides,
			hasRainbow,
			hasSwatches,
			language: grammar,
		},
		hasNumbers,
		tabSize,
		wrap: isWrapped,
		wrapsAt,
	});
	const parts = useRef({
		aids: new Compartment(),
		authors: new Compartment(),
		inline: new Compartment(),
		stage: new Compartment(),
		language: new Compartment(),
		mode: new Compartment(),
		template: new Compartment(),
		numbers: new Compartment(),
		spelling: new Compartment(),
		tabs: new Compartment(),
		wrap: new Compartment(),
	});

	useEffect(() => {
		latest.current = {
			changeNow,
			authors,
			base,
			foldsRemoved,
			hasInlineChanges,
			keepAs,
			labels,
			onChange,
			onFormat,
			onStage,
			onSave,
			path,
			readOnly,
			template,
			text,
			aids: {
				anchorWords,
				columns,
				hasGuides,
				hasRainbow,
				hasSwatches,
				language: grammar,
			},
			hasNumbers,
			tabSize,
			wrap: isWrapped,
			wrapsAt,
		};
	});

	/** Says on the page where the cursor is: the status bar shows it. */
	const tellCursor = (state: EditorState) => {
		const { empty, from, head, to } = state.selection.main;
		const at = state.doc.lineAt(head);

		keepCursorLine(latest.current.path, at.number);

		const placeOf = (offset: number): [number, number] => {
			const line = state.doc.lineAt(offset);

			return [line.number - 1, offset - line.from];
		};

		globalThis.dispatchEvent(
			new CustomEvent<EditorCursor>(EDITOR_CURSOR, {
				detail: {
					column: head - at.from + 1,
					line: at.number,
					path: latest.current.path,
					chosen: empty
						? undefined
						: {
								from: state.doc.lineAt(from).number,
								to: state.doc.lineAt(to).number,
							},
					selection: empty
						? undefined
						: {
								end: placeOf(to),
								start: placeOf(from),
								text: () => state.sliceDoc(from, to),
							},
				},
			}),
		);
	};

	/** Whether a change can be staged is told when it changes; who stages, when asked. */
	const staging = (canStage: boolean) =>
		stagedBy(
			canStage ? (staged) => latest.current.onStage?.(staged) : undefined,
		);

	// a state is a document with everything the editor does: a new file is a new one,
	// so that undoing never brings back the file before it
	const stateOf = (document: string, kept?: unknown) => {
		const config = {
			doc: document,
			extensions: [
				parts.current.authors.of(
					authored(latest.current.authors, setCard),
				),
				parts.current.numbers.of(numbered(latest.current.hasNumbers)),
				// between the numbers and the fold marks, where an editor of code has it
				latest.current.base === undefined
					? []
					: [
							changeGutter(latest.current.labels.changes),
							parts.current.stage.of(
								staging(Boolean(latest.current.onStage)),
							),
							changeMap,
							parts.current.inline.of(
								traced(
									latest.current.hasInlineChanges,
									latest.current.labels.changes,
									latest.current.foldsRemoved,
								),
							),
						],
				highlightActiveLineGutter(),
				foldGutter({
					markerDOM: (isOpen) => {
						const mark = globalThis.document.createElement('span');

						mark.textContent = isOpen ? '⌄' : '›';
						mark.title = isOpen ? '−' : '+';
						if (!isOpen) mark.dataset.folded = '';

						return mark;
					},
				}),
				history(),
				drawSelection(),
				highlightSpecialChars(),
				indentOnInput(),
				bracketMatching(),
				highlightActiveLine(),
				highlightSelectionMatches(),
				search({ top: true }),
				// a tag has two names, and what is found may be several
				EditorState.allowMultipleSelections.of(true),
				appKeys(),
				editorActions(() => latest.current.onFormat?.()),
				textActions((view, action) =>
					latest.current.changeNow(view, action),
				),
				parts.current.tabs.of(
					EditorState.tabSize.of(latest.current.tabSize),
				),
				keymap.of([
					{
						key: 'Mod-s',
						preventDefault: true,
						run: () => {
							latest.current.onSave?.();

							return true;
						},
					},
					...defaultKeymap,
					...historyKeymap,
					...searchKeymap,
					...foldKeymap,
					indentWithTab,
				]),
				EditorView.updateListener.of((update) => {
					const isOurs = update.transactions.some((transaction) =>
						transaction.annotation(fromOutside),
					);

					if (update.docChanged && !isOurs)
						latest.current.onChange?.(
							withLineEnds(
								update.state.doc.toString(),
								isCrlf.current,
							),
						);
					if (update.view.hasFocus) tellCursor(update.state);

					const now = changesOf(update.state);

					if (now.changes !== changesOf(update.startState).changes)
						setChanges({
							...now,
							go: (step) => void goToChange(step)(update.view),
						});
				}),
				EditorView.contentAttributes.of({
					'aria-label': latest.current.labels.editor,
				}),
				codeTheme,
				parts.current.mode.of(mode(latest.current.readOnly)),
				parts.current.wrap.of(
					wrapping(latest.current.wrap, latest.current.wrapsAt),
				),
				parts.current.template.of(named(latest.current.template)),
				parts.current.aids.of(aided(latest.current.aids)),
				parts.current.language.of([]),
				parts.current.spelling.of([]),
			],
		};

		if (kept !== undefined)
			try {
				return EditorState.fromJSON(kept, config, KEPT_FIELDS);
			} catch {
				// kept by an editor that was another: it starts as a new one
			}

		return EditorState.create(config);
	};

	useEffect(() => {
		const element = host.current;

		if (!element) return;

		const { keepAs: name, path: shown, text: held } = latest.current;
		const plain = held.replaceAll('\r\n', '\n');
		const kept = name === undefined ? undefined : keptEditors.get(name);
		// what was kept is of this file as it is now, or it is of no use
		const isKept =
			kept?.path === shown &&
			(kept.state as { doc?: unknown } | null)?.doc === plain;
		const view = new EditorView({
			parent: element,
			scrollTo: isKept ? kept.scroll : undefined,
			state: stateOf(held, isKept ? kept.state : undefined),
		});

		editor.current = view;
		views.set(element, view);
		// it gets there once it is laid out: until it moves, that is where it is
		owed.current = isKept ? kept.scroll : undefined;
		view.scrollDOM.addEventListener(
			'scroll',
			() => {
				owed.current = undefined;
			},
			{ once: true, passive: true },
		);

		return () => {
			const { keepAs, path: left } = latest.current;

			if (keepAs !== undefined)
				keepEditor(keepAs, {
					path: left,
					scroll: leftAt.current ?? view.scrollSnapshot(),
					state: view.state.toJSON(KEPT_FIELDS),
				});

			keepCursorLine(left, null);
			views.delete(element);
			editor.current = null;
			view.destroy();
		};
		// the editor is made once: what changes after reaches it below
	}, []);

	// where it was scrolled to is read while it is still on the page: by the time the
	// editor is let go, its element is out of it and scrolled nowhere
	useLayoutEffect(
		() => () => {
			// one that left before it got to where it was kept at is still there
			leftAt.current = owed.current ?? editor.current?.scrollSnapshot();
		},
		[],
	);

	// the text is replaced when the file is another one, or when it is not what the
	// editor holds: what the person types comes back as `text` and changes nothing
	useEffect(() => {
		const view = editor.current;

		if (!view) return;

		if (shownPath.current !== path || text.includes('\n'))
			isCrlf.current = text.includes('\r\n');

		if (shownPath.current !== path) {
			shownPath.current = path;
			view.setState(stateOf(text));

			return;
		}

		const held = view.state.doc.toString();

		if (isTrimmed && view.hasFocus && held.trim() === text.trim()) return;

		const next = text.replaceAll('\r\n', '\n');

		if (held !== next)
			view.dispatch({
				annotations: fromOutside.of(true),
				changes: changesBetween(held, next),
			});
	}, [isTrimmed, path, text]);

	// after the text: a file that is another one starts with no marks, and is told
	// what its repository has once that is read
	useEffect(() => {
		if (base !== undefined)
			editor.current?.dispatch({ effects: setBase.of(base) });
	}, [base, path]);

	const hasColumn = authors?.hasColumn ?? false;
	const isInLine = authors?.isInLine ?? false;

	useEffect(() => {
		editor.current?.dispatch({
			effects: parts.current.authors.reconfigure(
				authored(latest.current.authors, setCard),
			),
		});
	}, [hasColumn, isInLine, path]);

	// once the authors are shown: they are told who wrote what
	useEffect(() => {
		if (hasColumn || isInLine)
			editor.current?.dispatch({ effects: setBlame.of(blame ?? null) });
	}, [blame, hasColumn, isInLine, path]);

	useEffect(() => {
		editor.current?.dispatch({
			effects: parts.current.inline.reconfigure(
				traced(
					hasInlineChanges,
					latest.current.labels.changes,
					foldsRemoved,
				),
			),
		});
	}, [foldsRemoved, hasInlineChanges, path]);

	const canStage = onStage !== undefined;

	useEffect(() => {
		editor.current?.dispatch({
			effects: parts.current.stage.reconfigure(staging(canStage)),
		});
	}, [canStage, path]);

	const tellShown = useEffectEvent(() => onLineShown?.());

	// after the text: the line is of the file that is there now
	useEffect(() => {
		const view = editor.current;

		if (!view || line === undefined) return;

		const { doc } = view.state;
		const start = Math.min(Math.max(line, 1), doc.lines);
		const { from } = doc.line(start);
		const isRange = endLine !== undefined && endLine > line;
		const { to } = doc.line(isRange ? Math.min(endLine, doc.lines) : start);

		view.dispatch({
			effects: EditorView.scrollIntoView(from, {
				y: isRange ? 'start' : 'center',
				yMargin: 48,
			}),
			selection:
				isRange || isLineQuiet
					? { anchor: to, head: from }
					: { anchor: from },
		});
		if (!isLineQuiet) view.focus();
		tellShown();
	}, [endLine, isLineQuiet, line, path]);

	useEffect(() => {
		editor.current?.dispatch({
			effects: parts.current.mode.reconfigure(mode(readOnly)),
		});
	}, [readOnly, path]);

	useEffect(() => {
		editor.current?.dispatch({
			effects: [
				parts.current.wrap.reconfigure(wrapping(isWrapped, wrapsAt)),
				parts.current.numbers.reconfigure(numbered(hasNumbers)),
				parts.current.tabs.reconfigure(EditorState.tabSize.of(tabSize)),
			],
		});
	}, [hasNumbers, isWrapped, path, tabSize, wrapsAt]);

	useEffect(() => {
		editor.current?.dispatch({
			effects: parts.current.aids.reconfigure(
				aided({
					anchorWords,
					columns,
					hasGuides,
					hasRainbow,
					hasSwatches,
					language: grammar,
				}),
			),
		});
	}, [
		anchorWords,
		columns,
		grammar,
		hasGuides,
		hasRainbow,
		hasSwatches,
		path,
	]);

	useEffect(() => {
		editor.current?.dispatch({
			effects: parts.current.template.reconfigure(named(template)),
		});
	}, [template, path]);

	// the page this text makes, when it is beside it, moves with the editor
	useEffect(() => {
		const view = editor.current;

		if (!view) return;

		return followScroll(
			{ from: 'editor', path, scroller: view.scrollDOM },
			() => {
				const { scrollTop } = view.scrollDOM;
				const block = view.lineBlockAtHeight(scrollTop);

				return (
					view.state.doc.lineAt(block.from).number +
					(scrollTop - block.top) / Math.max(block.height, 1)
				);
			},
			(line) => {
				const whole = Math.min(
					Math.max(Math.floor(line), 1),
					view.state.doc.lines,
				);
				const block = view.lineBlockAt(view.state.doc.line(whole).from);

				view.scrollDOM.scrollTop =
					block.top + (line - whole) * block.height;
			},
		);
	}, [path]);

	// the grammar comes after the text: the file is readable while it is brought
	useEffect(() => {
		let isCurrent = true;

		if (!grammar) {
			editor.current?.dispatch({
				effects: parts.current.language.reconfigure([]),
			});

			return;
		}

		void (async () => {
			const [language, aids] = await Promise.all([
				loadLanguage(grammar).catch(() => null),
				loadAids(grammar).catch(() => null),
			]);

			if (isCurrent && language)
				editor.current?.dispatch({
					effects: parts.current.language.reconfigure([
						language,
						aids ?? [],
						// one that knows its language has its own; a file on show offers none
						readOnly ||
						template ||
						grammar === 'dbml' ||
						grammar === 'vdbml'
							? []
							: codeSuggestions(grammar),
					]),
				});
		})();

		return () => {
			isCurrent = false;
		};
		// and after a file that is another one: its editor starts with no grammar, even
		// when it is the grammar of the one before (a draft saved under a name)
	}, [grammar, path, readOnly, template]);

	/** What the menus of the editor are made of, as it is now. */
	const menuOf = (view: EditorView): EditorMenuOf => {
		const expression = regexAt(view.state, grammar);

		return {
			onTryRegex:
				expression &&
				(() => openRegex({ title: regex.title, work: expression })),
			anchorWords: own?.anchorWords ?? [],
			keys: config?.keybindings,
			onFormat,
			path,
			texts: { keyboard, pane, tools: viewers.tools },
			git:
				own && typeof base === 'string'
					? {
							authorColumn: own.authorColumn,
							inlineChanges: own.inlineChanges,
							turn: (name) =>
								void updateConfig((current) => ({
									...current,
									editor: {
										...current.editor,
										[name]: !current.editor[name],
									},
								})),
						}
					: undefined,
			onText: (action) => changeNow(view, action),
			onSort: () => {
				if (!sortKeys(view))
					toast(viewers.tools.sortFailed, { tone: 'warning' });
				view.focus();
			},
		};
	};

	/** What can be done with a word that is wrong. */
	const wordItems = (view: EditorView, word: Word, onLook?: () => void) =>
		spelling
			? spellingItems({
					isFile: true,
					onLook,
					spelling,
					suggestions: knownSuggestions(
						word.word,
						spelling.languages,
					),
					texts: { spelling: spellingTexts },
					word,
					onReplace: (insert) => {
						view.dispatch({
							changes: { from: word.from, insert, to: word.to },
							selection: { anchor: word.from + insert.length },
							userEvent: 'input.complete',
						});
						view.focus();
					},
				})
			: [];

	/** Offers, under a word that is wrong, what it may be. */
	const offerWord = async (view: EditorView, word: Word) => {
		if (!spelling) return;

		await suggestionsOf(word.word, spelling.languages);

		// what was written meanwhile is not that word
		if (view.state.sliceDoc(word.from, word.to) === '') return;

		showMenu(menuPlace(view, word.from), wordItems(view, word), {
			label: spellingTexts.menu(word.word),
		});
	};

	const offerWordNow = useEffectEvent(offerWord);

	useEffect(() => {
		editor.current?.dispatch({
			effects: parts.current.spelling.reconfigure(
				spelling && spelledAs
					? spellingMarks({
							isCode: spelledAs === 'code',
							spelling,
							onOffer: (view, word) =>
								void offerWordNow(view, word),
						})
					: [],
			),
		});
	}, [path, spelledAs, spelling]);

	/** The menu of a right click on the text; nothing for one on what is among its lines. */
	const menuAt = useEffectEvent(
		({ clientX: x, clientY: y, target }: EditorPress) => {
			const view = editor.current;

			// the cards and the boxes among the lines are not the text
			if (!view || !(target as Element).closest('.cm-line, .cm-content'))
				return undefined;

			const at = view.posAtCoords({ x, y });
			const { from, to } = view.state.selection.main;

			// out of what is chosen, it is about where it was pressed
			if (at !== null && (at < from || at > to))
				view.dispatch({ selection: { anchor: at } });

			view.focus();

			const word = at === null ? undefined : wrongAt(view, at);

			return editorMenu(view, {
				...menuOf(view),
				spelling:
					word &&
					wordItems(view, word, () => void offerWord(view, word)),
			});
		},
	);

	const offer = useEffectEvent((what: 'anchors' | 'surround') => {
		const view = editor.current;

		if (!view) return;

		const of = menuOf(view);
		const items =
			what === 'surround'
				? surroundItems(view, of)
				: anchorItems(view, of);

		if (items.length === 0) {
			toast(viewers.tools.noAnchors, { tone: 'info' });

			return;
		}

		view.focus();
		showMenu(menuPlace(view, view.state.selection.main.head), items, {
			label: viewers.tools[what],
		});
	});
	const sortNow = useEffectEvent(() => {
		if (editor.current) menuOf(editor.current).onSort();
	});

	// what is out of it acts on it: the palette, and the menu of the pane it is in
	useEffect(() => {
		if (!host.current) return;

		return tellEditor(host.current, {
			canEdit: () => !latest.current.readOnly,
			isJson: () => latest.current.aids.language === 'json',
			menu: (press) => menuAt(press),
			offer: (what) => offer(what),
			sortKeys: () => sortNow(),
			change: (action) => {
				if (editor.current) changeNow(editor.current, action);
			},
		});
	}, []);

	return (
		<>
			<div
				className={`${styles.viewer} ${syntax.syntax}`}
				data-code-viewer=''
				onContextMenu={showEditorMenu}
				data-read-only={readOnly || undefined}
				ref={host}
			/>
			{card &&
				renderAuthor &&
				createPortal(
					renderAuthor(card.part, card.line, card.close),
					card.host,
				)}
			{renderChanges?.(changes)}
		</>
	);
};
