import { Icon, type IconName, Tooltip } from '#libs/ui-core';
import { useAtomValue } from 'jotai';
import { useGitCommands } from '../../features/git/git-commands.hook.ts';
import { gitRemoteAtom, gitViewAtom } from '../../features/git/git.store.ts';
import { useRemoteWait } from '../../features/git/remote-wait.hook.ts';
import { useCompactGit } from '../../features/git/sensitive.hook.ts';
import { MENU_ICONS } from '../../features/menus/menu-icons.ts';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { ipc } from '../../ipc/ipc.ts';
import styles from './StatusBar.module.css';

/**
 * Brings what the remote of the branch has and sends what it does not, with how much of
 * each there is. A branch that follows none is published. While git is at it, it turns,
 * and once it takes long a press stops it.
 *
 * @returns sync button; nothing when on no branch
 */
export const SyncStatus = () => {
	const texts = useAppTexts().git;
	const status = useAtomValue(gitViewAtom)?.status;
	const isRemote = useAtomValue(gitRemoteAtom);
	const isLong = useRemoteWait();
	const isCompact = useCompactGit();
	const commands = useGitCommands();

	if (!status || status.detached) return null;

	const { ahead, behind, upstream } = status;
	const isNew = upstream === null;
	const waiting = [
		behind > 0 && texts.behind(behind),
		ahead > 0 && texts.ahead(ahead),
	]
		.filter(Boolean)
		.join(', ');
	const name = isLong
		? texts.cancelRemote
		: isRemote
			? texts.syncing
			: isNew
				? texts.publish
				: texts.sync;
	const icon: IconName =
		isNew && !isRemote ? MENU_ICONS.publish : MENU_ICONS.sync;

	return (
		<Tooltip
			content={
				isNew || isRemote || !waiting ? name : `${name}: ${waiting}`
			}
			side='top'
		>
			<button
				aria-label={waiting && !isNew ? `${name}: ${waiting}` : name}
				className={`${styles.item} ${styles.sync}`}
				data-busy={isRemote || undefined}
				data-git-sync
				disabled={!isLong && !commands?.sync}
				onClick={() =>
					isLong ? void ipc().git.cancel() : commands?.sync?.()
				}
				type='button'
			>
				<Icon name={icon} size='sm' />
				{behind > 0 && <span aria-hidden>↓{behind}</span>}
				{ahead > 0 && !isNew && <span aria-hidden>↑{ahead}</span>}
				{isNew && !isCompact && !isRemote && (
					<span aria-hidden>{texts.publish}</span>
				)}
			</button>
		</Tooltip>
	);
};
