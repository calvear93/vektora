import { Compartment, type Extension } from '@codemirror/state';
import { EditorView, ViewPlugin } from '@codemirror/view';
import { type EditorConfig } from '../../../ipc/ipc.model.ts';

/** How far each measure of the editors goes: a file of settings may say anything. */
export const EDITOR_RANGES = {
	cursorWidth: { max: 8, min: 1 },
	fontSize: { max: 40, min: 8 },
	letterSpacing: { max: 8, min: -2 },
	lineHeight: { max: 4, min: 1 },
	paddingTop: { max: 60, min: 0 },
} as const;

export const CURSOR_STYLES = ['bar', 'block', 'underline'] as const;
export const CURSOR_BLINKS = ['blink', 'smooth', 'solid'] as const;
export const WRAP_INDENTS = ['none', 'same'] as const;

/** What the settings of the editors are to begin with, of how the code looks. */
export const EDITOR_LOOK = {
	activeLine: true,
	cursorBlink: 'blink',
	cursorStyle: 'bar',
	cursorWidth: 1.2,
	fontFamily: '',
	fontLigatures: true,
	fontSize: 13.5,
	fontWeight: 400,
	letterSpacing: 0,
	lineHeight: 1.6,
	paddingTop: 12,
	wrapIndent: 'none',
} as const satisfies Partial<EditorConfig>;

type Measure = keyof typeof EDITOR_RANGES;

/**
 * A measure of the editors, within what it can be.
 *
 * @param name - which one
 * @param value - what the settings say
 *
 * @returns the measure; the one to begin with when it is not a number
 */
export const measureOf = (name: Measure, value: number) => {
	const { max, min } = EDITOR_RANGES[name];

	return Number.isFinite(value)
		? Math.min(max, Math.max(min, value))
		: EDITOR_LOOK[name];
};

const BLINKS: Record<string, readonly [timing: string, count: string]> = {
	blink: ['steps(1)', 'infinite'],
	smooth: ['ease-in-out', 'infinite'],
	solid: ['steps(1)', '0'],
};

/**
 * What the styles of every editor read (code.theme.ts).
 *
 * @param editor - the settings of the editors
 * @param terminalFont - the font of the terminals: the one of the code when it has none
 *
 * @returns the variables, by their names; an empty one is not set
 */
export const lookVariables = (
	editor: EditorConfig,
	terminalFont: string,
): Record<string, string> => {
	const [blink, count] = BLINKS[editor.cursorBlink] ?? BLINKS.blink!;
	const weight = Math.min(900, Math.max(100, editor.fontWeight || 400));

	return {
		'--code-active-line': editor.activeLine ? '' : 'transparent',
		'--code-blink': blink,
		'--code-blink-count': count,
		'--code-cursor-width': `${measureOf('cursorWidth', editor.cursorWidth)}px`,
		'--code-ligatures': editor.fontLigatures ? 'normal' : 'none',
		'--code-line-height': String(
			measureOf('lineHeight', editor.lineHeight),
		),
		'--code-padding-top': `${measureOf('paddingTop', editor.paddingTop)}px`,
		'--code-size': `${measureOf('fontSize', editor.fontSize)}px`,
		'--code-spacing': `${measureOf('letterSpacing', editor.letterSpacing)}px`,
		'--code-weight': String(weight),
		'--viewer-font': editor.fontFamily.trim() || terminalFont.trim(),
	};
};

/** What the page is told once its editors look another way. */
const LOOK_CHANGED = 'vektora:editor-look';

/** Has every editor of the page measure its lines again: they are drawn another way. */
export const measureEditors = () => {
	globalThis.dispatchEvent(new Event(LOOK_CHANGED));
};

/**
 * Has every editor of the page look as the settings say.
 *
 * @param editor - the settings of the editors
 * @param terminalFont - the font of the terminals
 */
export const wearEditorLook = (editor: EditorConfig, terminalFont: string) => {
	const { dataset, style } = document.documentElement;

	for (const [name, value] of Object.entries(
		lookVariables(editor, terminalFont),
	))
		if (value) style.setProperty(name, value);
		else style.removeProperty(name);

	dataset.codeCursor = editor.cursorStyle;
	measureEditors();
};

/**
 * Two themes that say nothing: an editor reads how tall its lines are again only when its
 * theme is another, or when its text is as tall as it was not. A short text fills its
 * editor, and is always as tall.
 */
const TURNS = [EditorView.theme({}), EditorView.theme({})] as const;
const turn = new Compartment();

/**
 * Has an editor measure itself again when the look changes: its lines are as tall as it
 * last saw them, and its cursor is where the letters were.
 */
export const followLook: Extension = [
	turn.of(TURNS[0]),
	ViewPlugin.define((view) => {
		let turns = 0;
		const measure = () => {
			turns += 1;
			view.dispatch({
				effects: turn.reconfigure(TURNS[turns % 2]!),
				// one that is told again has its cursor and its ground drawn again
				selection: view.state.selection,
			});
		};

		globalThis.addEventListener(LOOK_CHANGED, measure);

		return {
			destroy: () =>
				globalThis.removeEventListener(LOOK_CHANGED, measure),
		};
	}),
];
