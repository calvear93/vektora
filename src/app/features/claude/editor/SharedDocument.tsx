import { Icon, Tooltip } from '#libs/ui-core';
import { useAtom, useAtomValue } from 'jotai';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import { linesOf } from './editor.model.ts';
import {
	editorPanesAtom,
	seenDocumentAtom,
	toldEditorsAtom,
	unsharedAtom,
} from './editor.store.ts';
import styles from './SharedDocument.module.css';

/**
 * What the Claude of a terminal is told of the file the person looks at, in its bar; a
 * press stops it, and another one goes on.
 *
 * @param props - shared document props
 * @param props.paneId - the terminal
 *
 * @returns shared document; nothing while its Claude has not the app as its editor
 */
export const SharedDocument = ({ paneId }: { paneId: string }) => {
	const texts = useAppTexts().claudeEditor;
	const isConnected = useAtomValue(editorPanesAtom).has(paneId);
	const isTold = useAtomValue(toldEditorsAtom).has(paneId);
	const seen = useAtomValue(seenDocumentAtom);
	const [unshared, setUnshared] = useAtom(unsharedAtom);

	if (!isConnected) return null;

	const isShared = !unshared.has(paneId);
	const file = isShared && isTold ? seen : null;
	const name = file?.path.split(/[/\\]/u).at(-1);
	const lines = file ? linesOf(file) : 0;
	const hint = isShared
		? file
			? texts.isShared(name ?? '')
			: texts.isNothing
		: texts.isNotShared;

	return (
		<Tooltip content={hint}>
			<button
				aria-label={texts.share}
				aria-pressed={isShared}
				className={styles.root}
				data-shared-document
				onClick={() => {
					const others = [...unshared].filter((id) => id !== paneId);

					setUnshared(
						new Set(isShared ? [...others, paneId] : others),
					);
				}}
				type='button'
			>
				<Icon name='eye' size='sm' />
				{name && <span className={styles.name}>{name}</span>}
				{lines > 0 && <span>{texts.lines(lines)}</span>}
			</button>
		</Tooltip>
	);
};
