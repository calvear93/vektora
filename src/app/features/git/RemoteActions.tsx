import { Icon, type IconName, Tooltip } from '#libs/ui-core';
import { useAtomValue } from 'jotai';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { MENU_ICONS } from '../menus/menu-icons.ts';
import { type GitCommands, useGitCommands } from './git-commands.hook.ts';
import { gitViewAtom } from './git.store.ts';
import { useCompactGit } from './sensitive.hook.ts';
import styles from './RemoteActions.module.css';

/** What there is, in the order of each look: to sync goes first, or last and apart. */
const ORDER = ['sync', 'fetch', 'fetchAll', 'pull', 'push'] as const;
const ORDER_COMPACT = ['fetch', 'fetchAll', 'pull', 'push', 'sync'] as const;

const ICONS: Record<keyof GitCommands, IconName> = {
	fetch: MENU_ICONS.fetch,
	fetchAll: MENU_ICONS.fetchAll,
	pull: MENU_ICONS.pull,
	push: MENU_ICONS.push,
	sync: MENU_ICONS.sync,
};

export interface RemoteActionsProps {
	/** Called, and waited for, before one is done: what floats closes. */
	onLeave?: () => Promise<void> | void;
}

/**
 * What can be asked of the remote of the repository, one press each: with its word under
 * it, or as an icon alone.
 *
 * @param props - remote actions props
 *
 * @returns remote actions; nothing when in no repository
 */
export const RemoteActions = ({ onLeave }: RemoteActionsProps) => {
	const texts = useAppTexts().git;
	const status = useAtomValue(gitViewAtom)?.status;
	const isCompact = useCompactGit();
	const commands = useGitCommands();

	if (!status) return null;

	const isNew = status.upstream === null;
	const names: Record<keyof GitCommands, string> = {
		fetch: texts.fetch,
		fetchAll: texts.fetchAll,
		pull: texts.pull,
		push: isNew ? texts.publish : texts.push,
		sync: texts.sync,
	};
	const count = [
		status.behind > 0 && `↓${status.behind}`,
		status.ahead > 0 && `↑${status.ahead}`,
	]
		.filter(Boolean)
		.join(' ');

	return (
		<div
			aria-label={texts.remote}
			className={styles.root}
			data-compact={isCompact || undefined}
			role='group'
		>
			{(isCompact ? ORDER_COMPACT : ORDER).map((action) => {
				const isWorded = !isCompact || action === 'sync';
				const button = (
					<button
						aria-label={names[action]}
						className={styles.action}
						data-action={action}
						disabled={!commands?.[action]}
						onClick={async () => {
							await onLeave?.();
							commands?.[action]?.();
						}}
						type='button'
					>
						<Icon
							name={
								action === 'push' && isNew
									? MENU_ICONS.publish
									: ICONS[action]
							}
							size='sm'
						/>
						{isWorded && (
							<span>
								{action === 'fetchAll'
									? texts.fetchAllShort
									: names[action]}
							</span>
						)}
						{isCompact && action === 'sync' && count && (
							<span aria-hidden>{count}</span>
						)}
					</button>
				);

				return isWorded ? (
					<span key={action}>{button}</span>
				) : (
					<Tooltip content={names[action]} key={action}>
						{button}
					</Tooltip>
				);
			})}
		</div>
	);
};
