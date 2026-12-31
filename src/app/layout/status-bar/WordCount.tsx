import { formatNumber, useLocale } from '#libs/ui-core';
import { useAtomValue } from 'jotai';
import { useDeferredValue, useEffect, useState } from 'react';
import { TERMINAL_SELECTION } from '../../features/terminal/terminal.session.ts';
import { documentsAtom } from '../../features/viewers/documents.store.ts';
import { viewOf } from '../../features/viewers/language.model.ts';
import { activePaneAtom } from '../../features/workspace/workspace.store.ts';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { countText } from './status.model.ts';
import styles from './StatusBar.module.css';

/**
 * The text selected now: in the page, or in a terminal, which draws its own.
 *
 * @returns the text; empty when nothing is selected
 */
const useSelectedText = () => {
	const [selected, setSelected] = useState('');

	useEffect(() => {
		const fromPage = () =>
			setSelected(document.getSelection()?.toString() ?? '');
		const fromTerminal = (event: Event) =>
			setSelected(String((event as CustomEvent<string>).detail));

		document.addEventListener('selectionchange', fromPage);
		globalThis.addEventListener(TERMINAL_SELECTION, fromTerminal);

		return () => {
			document.removeEventListener('selectionchange', fromPage);
			globalThis.removeEventListener(TERMINAL_SELECTION, fromTerminal);
		};
	}, []);

	return selected;
};

/**
 * How many words the document of the current pane has; with text selected, there or
 * in a terminal, how many are selected.
 *
 * @returns word count; nothing when there is no text to count
 */
export const WordCount = () => {
	const texts = useAppTexts().status;
	const { locale } = useLocale();
	const pane = useAtomValue(activePaneAtom);
	const documents = useAtomValue(documentsAtom);
	// a line end alone is no selection a person made
	const selected = useSelectedText().trim();
	const held = pane ? documents[pane.id] : undefined;
	// counted a moment after it is typed: a long document is not split at each key
	const text = useDeferredValue(
		selected ||
			(pane?.kind === 'document' &&
			held?.status === 'ready' &&
			// its words are among the marks of its file
			viewOf(held.path) !== 'notebook'
				? held.text
				: ''),
	);

	if (text === '') return null;

	const { characters, lines, words } = countText(text);
	const number = (value: number) => formatNumber(value, locale);

	return (
		<span
			className={styles.count}
			title={texts.countHint(number(lines), number(characters))}
		>
			{selected
				? texts.wordsSelected(number(words))
				: texts.words(number(words))}
		</span>
	);
};
