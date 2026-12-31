import { Icon, Popover } from '#libs/ui-core';
import { useAtom, useAtomValue, useSetAtom } from 'jotai';
import { asksAtom } from '../../features/claude/asks/asks.store.ts';
import { NoticesPanel } from '../../features/notifications/NoticesPanel.tsx';
import { isCalling } from '../../features/notifications/notifications.model.ts';
import {
	noticesOpenAtom,
	pendingNoticesAtom,
	seeNoticesAtom,
} from '../../features/notifications/notifications.store.ts';
import { quietAtom } from '../../features/notifications/quiet.store.ts';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import styles from './StatusBar.module.css';

/**
 * What waits for the person and what happened while they looked elsewhere: how many
 * things there are, and the panel to answer them.
 *
 * @returns notices button
 */
export const NoticesButton = () => {
	const texts = useAppTexts().notices;
	const pending = useAtomValue(pendingNoticesAtom);
	const asks = useAtomValue(asksAtom);
	const isQuiet = useAtomValue(quietAtom);
	const see = useSetAtom(seeNoticesAtom);
	const [isOpen, setOpen] = useAtom(noticesOpenAtom);
	const asking = new Set(asks.map(({ paneId }) => paneId));
	const count =
		asks.length +
		pending.filter(
			(notice) =>
				isCalling(notice) &&
				!(notice.paneId && asking.has(notice.paneId)),
		).length;

	return (
		<Popover
			align='end'
			className={styles.wide}
			label={texts.title}
			onOpenChange={(next) => {
				setOpen(next);
				// one that is about no tab and no run was seen by reading it
				if (!next) see(({ runId, tabId }) => !runId && !tabId);
			}}
			open={isOpen}
			renderTrigger={(props) => (
				<button
					{...props}
					aria-label={texts.count(count)}
					className={styles.item}
					data-asks={asks.length > 0 || undefined}
					data-news={count > 0 || undefined}
					title={texts.count(count)}
					type='button'
				>
					<Icon name={isQuiet ? 'bell-off' : 'bell'} size='sm' />
					{count > 0 && <span>{count}</span>}
				</button>
			)}
		>
			{isOpen && <NoticesPanel onClose={() => setOpen(false)} />}
		</Popover>
	);
};
