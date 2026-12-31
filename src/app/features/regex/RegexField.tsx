import {
	defaultKeymap,
	history,
	historyKeymap,
	insertNewline,
} from '@codemirror/commands';
import {
	EditorState,
	type Range,
	StateEffect,
	StateField,
} from '@codemirror/state';
import {
	Decoration,
	type DecorationSet,
	drawSelection,
	EditorView,
	keymap,
	placeholder,
	WidgetType,
} from '@codemirror/view';
import { useEffect, useRef } from 'react';
import { appKeys } from '../shortcuts/app-keys.extension.ts';
import { codeTheme } from '../viewers/code/code.theme.ts';
import { type Mark } from './regex.paint.ts';
import styles from './RegexField.module.css';

const setMarks = StateEffect.define<readonly Mark[]>();

/** Where a match with nothing in it is. */
class HereWidget extends WidgetType {
	override eq() {
		return true;
	}

	toDOM() {
		const here = document.createElement('span');

		here.className = styles.here;

		return here;
	}
}

const drawn = (marks: readonly Mark[], length: number): DecorationSet => {
	const ranges: Array<Range<Decoration>> = [];

	for (const { from, kind, title, to } of marks) {
		// one of a text that has already changed may be past its end
		if (from > length || to > length) continue;

		ranges.push(
			from === to
				? Decoration.widget({
						side: 1,
						widget: new HereWidget(),
					}).range(from)
				: Decoration.mark({
						attributes: title ? { title } : undefined,
						class: styles[kind],
					}).range(from, to),
		);
	}

	return Decoration.set(ranges, true);
};

const markField = StateField.define<DecorationSet>({
	create: () => Decoration.none,
	provide: (field) => EditorView.decorations.from(field),
	update: (now, { changes, effects, state }) => {
		const told = effects.find((effect) => effect.is(setMarks));

		return told
			? drawn(told.value as readonly Mark[], state.doc.length)
			: now.map(changes);
	},
});

export interface RegexFieldProps {
	hint: string;
	label: string;
	/** What is drawn in its own way. */
	marks: readonly Mark[];
	value: string;
	/** Whether it is as tall as what is in it, and Enter does not break its line. */
	isShort?: boolean;
	/** Whether it has the keyboard as soon as it is there. */
	isFocused?: boolean;
	onChange: (value: string) => void;
	/** Told what the pointer is over, or nothing. */
	onOver?: (at: number | undefined) => void;
}

/**
 * A text that is written with parts of it drawn in their own way: an expression by its
 * parts, or a text with what was found in it.
 *
 * @param props - regex field props
 *
 * @returns regex field
 */
export const RegexField = ({
	hint,
	isFocused = false,
	isShort = false,
	label,
	marks,
	onChange,
	onOver,
	value,
}: RegexFieldProps) => {
	const host = useRef<HTMLDivElement>(null);
	const editor = useRef<EditorView>(null);
	const latest = useRef({ onChange, onOver });
	const first = useRef({ hint, isFocused, isShort, label, value });

	useEffect(() => {
		latest.current = { onChange, onOver };
	});

	useEffect(() => {
		const begin = first.current;
		const view = new EditorView({
			parent: host.current!,
			state: EditorState.create({
				doc: begin.value,
				selection: { anchor: begin.value.length },
				extensions: [
					appKeys(),
					keymap.of([
						...(begin.isShort
							? [
									{
										key: 'Enter',
										run: () => true,
										shift: insertNewline,
									},
								]
							: []),
						...defaultKeymap,
						...historyKeymap,
					]),
					// what is written ends its lines as it is told, and is counted so
					EditorState.lineSeparator.of('\n'),
					history(),
					drawSelection(),
					placeholder(begin.hint),
					EditorView.lineWrapping,
					EditorView.contentAttributes.of({
						'aria-label': begin.label,
						'aria-multiline': String(!begin.isShort),
						autocapitalize: 'off',
						spellcheck: 'false',
					}),
					EditorView.updateListener.of(({ docChanged, state }) => {
						if (docChanged)
							latest.current.onChange(state.doc.toString());
					}),
					EditorView.domEventHandlers({
						mouseleave: () => latest.current.onOver?.(undefined),
						mousemove: ({ clientX, clientY }, editing) =>
							latest.current.onOver?.(
								editing.posAtCoords({
									x: clientX,
									y: clientY,
								}) ?? undefined,
							),
					}),
					markField,
					codeTheme,
				],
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

	useEffect(() => {
		const view = editor.current;

		if (view && view.state.doc.toString() !== value)
			view.dispatch({
				changes: {
					from: 0,
					insert: value,
					to: view.state.doc.length,
				},
			});
	}, [value]);

	useEffect(() => {
		editor.current?.dispatch({ effects: setMarks.of(marks) });
	}, [marks, value]);

	return (
		<div
			className={styles.field}
			data-short={isShort || undefined}
			ref={host}
		/>
	);
};
