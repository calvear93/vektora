import { followLook } from './editor-look.ts';
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { Annotation, Compartment, EditorState } from '@codemirror/state';
import { EditorView, keymap, placeholder } from '@codemirror/view';
import { useEffect, useRef } from 'react';
import { oneLine } from '../http/http.model.ts';
import { type TemplateContext } from '../http/template.model.ts';
import { templateExtension } from './template.extension.ts';
import styles from './TemplateField.module.css';

export interface TemplateFieldProps {
	/** What may be named between braces. */
	context: TemplateContext;
	/** Its name, for who cannot see it. */
	label: string;
	value: string;
	placeholder?: string;
	readOnly?: boolean;
	/** Words of its own to offer: the names of the headers there are. */
	words?: readonly string[];
	onChange: (value: string) => void;
	/** Called with Enter. */
	onEnter?: () => void;
	/** Called with what is pasted: what it takes is not written. */
	onPaste?: (text: string) => boolean;
}

/** Marks a change that came from outside (the `value` prop): it is not the person's. */
const fromOutside = Annotation.define<boolean>();

const NO_WORDS: readonly string[] = [];

const look = EditorView.theme({
	'&': { color: 'var(--ui-color-foreground)' },
	'&.cm-focused': { outline: 'none' },
	'.cm-line': { padding: '0 var(--ui-space-8)' },
	'.cm-placeholder': { color: 'var(--ui-color-placeholder)' },
	'.cm-content': {
		caretColor: 'var(--ui-color-foreground)',
		padding: 'var(--ui-space-4) 0',
	},
	'.cm-cursor': {
		borderInlineStartColor: 'var(--ui-color-foreground)',
	},
	'.cm-scroller': {
		fontSize: 'var(--ui-font-size-12)',
		fontVariantLigatures: 'var(--code-ligatures, normal)',
		letterSpacing: 'var(--code-spacing, 0)',
		lineHeight: '1.5',
		scrollbarWidth: 'none',
		fontFamily:
			"var(--viewer-font, ui-monospace, 'Cascadia Mono', consolas, monospace)",
	},
});

/**
 * A field of one line where the names of variables and secrets are coloured, told and
 * offered as they are typed.
 *
 * @param props - template field props
 *
 * @returns template field
 */
export const TemplateField = ({
	context,
	label,
	onChange,
	onEnter,
	onPaste,
	placeholder: hint,
	readOnly = false,
	value,
	words = NO_WORDS,
}: TemplateFieldProps) => {
	const host = useRef<HTMLDivElement>(null);
	const editor = useRef<EditorView>(null);
	const first = useRef({ context, hint, label, readOnly, value, words });
	const latest = useRef({ onChange, onEnter, onPaste });
	const parts = useRef({
		label: new Compartment(),
		mode: new Compartment(),
		template: new Compartment(),
	});

	useEffect(() => {
		latest.current = { onChange, onEnter, onPaste };
	});

	useEffect(() => {
		if (!host.current) return;

		const start = first.current;
		const view = new EditorView({
			parent: host.current,
			state: EditorState.create({
				doc: start.value,
				extensions: [
					history(),
					look,
					followLook,
					parts.current.label.of(
						EditorView.contentAttributes.of({
							'aria-label': start.label,
							'aria-multiline': 'false',
						}),
					),
					parts.current.mode.of(
						EditorState.readOnly.of(start.readOnly),
					),
					parts.current.template.of(
						templateExtension(start.context, start.words),
					),
					...(start.hint ? [placeholder(start.hint)] : []),
					// what is pasted with several lines goes in one
					EditorState.transactionFilter.of((transaction) => {
						if (transaction.newDoc.lines <= 1) return transaction;

						const text = oneLine(transaction.newDoc.toString());

						return {
							annotations: fromOutside.of(false),
							selection: { anchor: text.length },
							changes: {
								from: 0,
								insert: text,
								to: transaction.startState.doc.length,
							},
						};
					}),
					EditorView.domEventHandlers({
						paste: (event) => {
							const text =
								event.clipboardData?.getData('text/plain') ??
								'';

							if (!latest.current.onPaste?.(text)) return false;

							event.preventDefault();

							return true;
						},
					}),
					keymap.of([
						{
							key: 'Enter',
							run: () => {
								latest.current.onEnter?.();

								return true;
							},
						},
						...defaultKeymap,
						...historyKeymap,
					]),
					EditorView.updateListener.of((update) => {
						const isOurs = update.transactions.some((transaction) =>
							transaction.annotation(fromOutside),
						);

						if (update.docChanged && !isOurs)
							latest.current.onChange(
								update.state.doc.toString(),
							);
					}),
				],
			}),
		});

		editor.current = view;

		return () => {
			editor.current = null;
			view.destroy();
		};
		// the editor is made once: what changes after reaches it below
	}, []);

	useEffect(() => {
		const view = editor.current;
		const held = view?.state.doc.toString();

		if (!view || held === value) return;
		// a space that is being typed at an end is not kept in the file: it stays here
		if (view.hasFocus && held?.trim() === value.trim()) return;

		view.dispatch({
			annotations: fromOutside.of(true),
			changes: { from: 0, insert: value, to: view.state.doc.length },
		});
	}, [value]);

	useEffect(() => {
		editor.current?.dispatch({
			effects: parts.current.template.reconfigure(
				templateExtension(context, words),
			),
		});
	}, [context, words]);

	useEffect(() => {
		editor.current?.dispatch({
			effects: [
				parts.current.mode.reconfigure(
					EditorState.readOnly.of(readOnly),
				),
				parts.current.label.reconfigure(
					EditorView.contentAttributes.of({
						'aria-label': label,
						'aria-multiline': 'false',
					}),
				),
			],
		});
	}, [label, readOnly]);

	return <div className={styles.field} data-template-field='' ref={host} />;
};
