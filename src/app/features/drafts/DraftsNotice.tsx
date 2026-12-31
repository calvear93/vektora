import { Icon, Tooltip } from '#libs/ui-core';
import { useAtomValue, useSetAtom } from 'jotai';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { draftsAtom, previewDraftAtom } from './drafts.store.ts';
import styles from './Drafts.module.css';

/**
 * In the bar of an agent, that it left something written to be copied. It says so with
 * words until it is looked at; then its icon stays, to come back to it.
 *
 * @param props - drafts notice props
 * @param props.id - the agent, or the terminal where Claude was opened by hand
 *
 * @returns drafts notice; nothing when there is none
 */
export const DraftsNotice = ({ id }: { id: string }) => {
	const texts = useAppTexts().drafts;
	const held = useAtomValue(draftsAtom)[id];
	const preview = useSetAtom(previewDraftAtom);

	if (!held || held.ready.length === 0) return null;

	const count = held.ready.length;

	return (
		<Tooltip content={texts.noticeHint}>
			<button
				aria-label={texts.ready(count)}
				className={styles.notice}
				data-new={held.isNew || undefined}
				onClick={() => preview({ id })}
				type='button'
			>
				<Icon name='mail' size='sm' />
				<span>{held.isNew ? texts.ready(count) : count}</span>
			</button>
		</Tooltip>
	);
};
