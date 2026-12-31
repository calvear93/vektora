import { type Extension } from '@codemirror/state';
import { EditorView, ViewPlugin, type ViewUpdate } from '@codemirror/view';
import { changesOf } from './change-gutter.extension.ts';

/** How many marks are drawn: past it they would be one over another. */
const MARKS = 400;

interface Mark {
	bottom: number;
	kind: string;
	top: number;
}

/**
 * Marks over the scroll bar where the changes of the text are, to see at a glance how many
 * there are and where. It takes no presses: the bar is still the bar.
 */
export const changeMap: Extension = [
	ViewPlugin.fromClass(
		class {
			readonly dom = document.createElement('div');

			constructor(readonly view: EditorView) {
				this.dom.className = 'cm-changeMap';
				this.dom.setAttribute('aria-hidden', 'true');
				view.dom.append(this.dom);
				this.measure();
			}

			update({ geometryChanged, startState, state }: ViewUpdate) {
				if (
					geometryChanged ||
					changesOf(startState).changes !== changesOf(state).changes
				)
					this.measure();
			}

			measure() {
				this.view.requestMeasure<Mark[]>({
					key: this,
					read: (view) => {
						const { doc } = view.state;
						const height = Math.max(view.scrollDOM.scrollHeight, 1);
						const top = view.documentPadding.top;

						return changesOf(view.state)
							.changes.slice(0, MARKS)
							.map(({ from, kind, size }) => {
								const first = view.lineBlockAt(
									doc.line(
										Math.min(Math.max(from, 1), doc.lines),
									).from,
								);
								const last =
									size > 1
										? view.lineBlockAt(
												doc.line(
													Math.min(
														from + size - 1,
														doc.lines,
													),
												).from,
											)
										: first;

								return {
									bottom: (last.bottom + top) / height,
									kind,
									top:
										((kind === 'removed'
											? first.bottom
											: first.top) +
											top) /
										height,
								};
							});
					},
					write: (marks) => {
						this.dom.replaceChildren(
							...marks.map(({ bottom, kind, top }) => {
								const mark = document.createElement('i');

								mark.dataset.kind = kind;
								mark.style.insetBlockStart = `${top * 100}%`;
								mark.style.blockSize = `${Math.max(bottom - top, 0) * 100}%`;

								return mark;
							}),
						);
					},
				});
			}

			destroy() {
				this.dom.remove();
			}
		},
	),
	EditorView.baseTheme({
		'.cm-changeMap': {
			inlineSize: '5px',
			insetBlock: '0',
			insetInlineEnd: '0',
			pointerEvents: 'none',
			position: 'absolute',
			zIndex: '2',
		},
		'.cm-changeMap > i': {
			backgroundColor: 'var(--ui-color-success-base)',
			borderRadius: '1px',
			insetInline: '0',
			minBlockSize: '3px',
			position: 'absolute',
		},
		'.cm-changeMap > i[data-kind="changed"]': {
			backgroundColor: 'var(--ui-color-warning-base)',
		},
		'.cm-changeMap > i[data-kind="removed"]': {
			backgroundColor: 'var(--ui-color-danger-base)',
		},
	}),
];
