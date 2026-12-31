import { useAtomValue } from 'jotai';
import { useEffect, useState } from 'react';
import {
	EDITOR_CURSOR,
	type EditorCursor,
} from '../../features/viewers/cursor.event.ts';
import { documentsAtom } from '../../features/viewers/documents.store.ts';
import { LanguageButton } from '../../features/viewers/languages/LanguageButton.tsx';
import { activePaneAtom } from '../../features/workspace/workspace.store.ts';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import styles from './StatusBar.module.css';

/**
 * Where the cursor is in the current file, how its lines end and its language.
 *
 * @returns document status; nothing when the current pane is not a text
 */
export const DocumentStatus = () => {
	const texts = useAppTexts().status;
	const pane = useAtomValue(activePaneAtom);
	const held = useAtomValue(documentsAtom)[pane?.id ?? ''];
	const [cursor, setCursor] = useState<EditorCursor | null>(null);

	useEffect(() => {
		const handle = (event: Event) =>
			setCursor((event as CustomEvent<EditorCursor>).detail);

		globalThis.addEventListener(EDITOR_CURSOR, handle);

		return () => globalThis.removeEventListener(EDITOR_CURSOR, handle);
	}, []);

	if (pane?.kind !== 'document' || held?.status !== 'ready') return null;

	return (
		<>
			{cursor?.path === held.path && (
				<span className={styles.count}>
					{texts.position(cursor.line, cursor.column)}
				</span>
			)}
			<span className={styles.count} title={texts.lineEnds}>
				{held.saved.includes('\r\n') ? 'CRLF' : 'LF'}
			</span>
			<LanguageButton className={styles.item} path={held.path} />
		</>
	);
};
