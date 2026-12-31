import {
	Button,
	DropdownMenu,
	DropdownMenuSeparator,
	type IconName,
	Tooltip,
} from '#libs/ui-core';
import { useAtomValue } from 'jotai';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { ipc } from '../../ipc/ipc.ts';
import { MENU_ICONS } from '../menus/menu-icons.ts';
import { MenuEntry } from '../menus/menu.model.ts';
import { useGitActions } from './git-actions.hook.ts';
import { type GitStatus, syncStep } from './git.model.ts';
import { gitBusyAtom } from './git.store.ts';
import { useRemoteWait } from './remote-wait.hook.ts';
import styles from './SyncButton.module.css';

const ICONS = {
	fetch: MENU_ICONS.fetch,
	publish: MENU_ICONS.publish,
	pull: MENU_ICONS.pull,
	push: MENU_ICONS.push,
} as const satisfies Record<ReturnType<typeof syncStep>, IconName>;

/**
 * The remote of the branch: one button that does what is worth doing now, with how
 * many commits are waiting, and the rest beside it.
 *
 * @param props - sync button props
 * @param props.status - the state of the repository
 *
 * @returns sync button
 */
export const SyncButton = ({ status }: { status: GitStatus }) => {
	const texts = useAppTexts().git;
	const actions = useGitActions();
	const isBusy = useAtomValue(gitBusyAtom);
	const step = syncStep(status);
	const isLong = useRemoteWait();

	if (isLong)
		return (
			<span className={styles.root}>
				<Button
					icon='close'
					onClick={() => void ipc().git.cancel()}
					size='sm'
					variant='outlined'
				>
					{texts.cancelRemote}
				</Button>
			</span>
		);

	const waiting = [
		status.behind > 0 && texts.behind(status.behind),
		status.ahead > 0 && texts.ahead(status.ahead),
	].filter((text) => text !== false);

	return (
		<span className={styles.root}>
			<Tooltip
				content={
					waiting.length > 0
						? waiting.join(', ')
						: texts.syncHints[step]
				}
			>
				<Button
					className={styles.main}
					disabled={isBusy}
					icon={ICONS[step]}
					onClick={() => void actions.sync()}
					size='sm'
					variant={step === 'fetch' ? 'outlined' : 'filled'}
				>
					{texts[step]}
					{status.behind > 0 && (
						<span aria-hidden className={styles.count}>
							↓{status.behind}
						</span>
					)}
					{status.ahead > 0 && (
						<span aria-hidden className={styles.count}>
							↑{status.ahead}
						</span>
					)}
				</Button>
			</Tooltip>
			<DropdownMenu
				align='end'
				icon='chevron-down'
				label={texts.syncMore}
			>
				<MenuEntry
					disabled={isBusy}
					icon={MENU_ICONS.fetch}
					onSelect={() => void actions.fetch()}
				>
					{texts.fetch}
				</MenuEntry>
				<MenuEntry
					disabled={isBusy}
					icon={MENU_ICONS.fetchAll}
					onSelect={() => void actions.fetchAll()}
				>
					{texts.fetchAll}
				</MenuEntry>
				<MenuEntry
					disabled={isBusy || status.upstream === null}
					icon={MENU_ICONS.pull}
					iconTone='open'
					onSelect={() => void actions.pull()}
				>
					{texts.pull}
				</MenuEntry>
				<MenuEntry
					disabled={isBusy || status.upstream === null}
					icon={MENU_ICONS.rebase}
					onSelect={() => void actions.pullWith('rebase')}
				>
					{texts.pullRebaseLong}
				</MenuEntry>
				<DropdownMenuSeparator />
				<MenuEntry
					disabled={isBusy || status.detached}
					icon={
						status.upstream === null
							? MENU_ICONS.publish
							: MENU_ICONS.push
					}
					iconTone='run'
					onSelect={() => void actions.push()}
				>
					{status.upstream === null ? texts.publish : texts.push}
				</MenuEntry>
				<MenuEntry
					disabled={isBusy || status.detached}
					icon={MENU_ICONS.sync}
					onSelect={() => void actions.syncBoth()}
				>
					{texts.sync}
				</MenuEntry>
			</DropdownMenu>
		</span>
	);
};
