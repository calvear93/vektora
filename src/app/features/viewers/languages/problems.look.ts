import { type Diagnostic, lintGutter, linter } from '@codemirror/lint';
import { type Extension } from '@codemirror/state';
import { EditorView } from '@codemirror/view';

/** How long the writing rests before the text is looked at: it is wrong while it is typed. */
const REST = 400;

/** What is wrong is a wavy line under it, and its reason is a card as the others are. */
const look = EditorView.theme({
	'.cm-diagnostic': {
		maxInlineSize: '30rem',
		overflowWrap: 'anywhere',
		padding: 'var(--ui-space-8) var(--ui-space-12)',
		whiteSpace: 'pre-wrap',
	},
	'.cm-diagnostic-error': {
		borderInlineStart: '3px solid var(--ui-color-danger-base)',
	},
	'.cm-gutter-lint': { inlineSize: '0.75rem' },
	'.cm-lint-marker': {
		blockSize: '0.4375rem',
		inlineSize: '0.4375rem',
		marginBlockStart: '0.45rem',
	},
	'.cm-lint-marker-error': {
		backgroundColor: 'var(--ui-color-danger-base)',
		borderRadius: '50%',
		content: 'normal',
	},
	'.cm-lintPoint-error::after': {
		borderBlockEndColor: 'var(--ui-color-danger-base)',
	},
	'.cm-lintRange-error': {
		backgroundImage: 'none',
		textDecoration: 'underline wavy var(--ui-color-danger-base) 1px',
		textUnderlineOffset: '3px',
	},
	'.cm-tooltip.cm-tooltip-lint': { padding: '0' },
});

/** Something wrong in a text: what of it, by its characters, and why. */
export interface TextProblem {
	from: number;
	message: string;
	to: number;
}

/**
 * Marks what is wrong with a text on its lines, a moment after the writing rests. What
 * cannot be looked at is left without marks.
 *
 * @param problemsOf - what says what is wrong with a text
 *
 * @returns the extension
 */
export const problemMarks = (
	problemsOf: (text: string) => Promise<TextProblem[]>,
): Extension => [
	look,
	lintGutter(),
	linter(
		async ({ state }) => {
			const { length } = state.doc;
			const found = await problemsOf(state.doc.toString()).catch(
				() => [],
			);

			return found.map(({ from, message, to }): Diagnostic => ({
				from: Math.min(from, length),
				message,
				severity: 'error',
				to: Math.min(Math.max(from, to), length),
			}));
		},
		{ delay: REST },
	),
];
