import {
	countColumn,
	type Extension,
	RangeSetBuilder,
} from '@codemirror/state';
import {
	Decoration,
	type DecorationSet,
	EditorView,
	ViewPlugin,
	type ViewUpdate,
} from '@codemirror/view';

/** The most columns what goes on is taken in: past them there is no room left for it. */
const MOST = 40;

const marks = new Map<number, Decoration>();

const markOf = (columns: number) => {
	const known = marks.get(columns);

	if (known) return known;

	const mark = Decoration.line({
		attributes: { style: `--wrap-columns:${columns}` },
		class: 'cm-wrapIndent',
	});

	marks.set(columns, mark);

	return mark;
};

const decorate = (view: EditorView): DecorationSet => {
	const { doc, tabSize } = view.state;
	const builder = new RangeSetBuilder<Decoration>();

	for (const { from, to } of view.visibleRanges)
		for (let at = from; at <= to;) {
			const line = doc.lineAt(at);
			const start = /^\s*/u.exec(line.text)![0];
			const columns = Math.min(MOST, countColumn(start, tabSize));

			if (columns > 0 && start.length < line.length)
				builder.add(line.from, line.from, markOf(columns));
			at = line.to + 1;
		}

	return builder.finish();
};

const plugin = ViewPlugin.fromClass(
	class {
		decorations: DecorationSet;

		constructor(view: EditorView) {
			this.decorations = decorate(view);
		}

		update(update: ViewUpdate) {
			if (
				update.docChanged ||
				update.viewportChanged ||
				update.startState.tabSize !== update.state.tabSize
			)
				this.decorations = decorate(update.view);
		}
	},
	{ decorations: ({ decorations }) => decorations },
);

const look = EditorView.baseTheme({
	'.cm-line.cm-wrapIndent': {
		// the room at the start of a line (code.theme.ts), and that of its indentation
		paddingInlineStart:
			'calc(8px + var(--wrap-columns) * (1ch + var(--code-spacing, 0px)))',
		textIndent:
			'calc(var(--wrap-columns) * (-1ch - var(--code-spacing, 0px)))',
	},
});

/** Has what goes on of a line that is broken start under the start of its line. */
export const wrapIndent: Extension = [plugin, look];
