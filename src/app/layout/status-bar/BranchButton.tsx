import { formatNumber, HoverCard, Icon, useLocale } from '#libs/ui-core';
import { useAtomValue } from 'jotai';
import { BranchPicker } from '../../features/git/BranchPicker.tsx';
import card from '../../features/git/CommitCard.module.css';
import { gitViewAtom } from '../../features/git/git.store.ts';
import { useGitCounts } from '../../features/git/review/counts.hook.ts';
import {
	useCompactGit,
	useSensitive,
} from '../../features/git/sensitive.hook.ts';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { BranchCard } from './BranchCard.tsx';
import styles from './StatusBar.module.css';

/**
 * The branch the folder of the current pane is on, with how many lines are not in a
 * commit yet, and whether it is one the person wants to be told about. Pressed, it lists
 * the branches.
 *
 * @returns branch button; nothing when the folder is in no repository
 */
export const BranchButton = () => {
	const texts = useAppTexts();
	const status = useAtomValue(gitViewAtom)?.status;

	const isSensitive = useSensitive()(status?.branch);
	const isCompact = useCompactGit();
	const { locale } = useLocale();
	const counts = [...useGitCounts().values()];

	if (!status) return null;

	const added = counts.reduce((sum, count) => sum + count.added, 0);
	const removed = counts.reduce((sum, count) => sum + count.removed, 0);
	const name = status.branch ?? texts.git.detached;
	const label = [
		texts.status.branchOf(name),
		isSensitive && texts.git.sensitiveBranch,
		status.operation && texts.git.operations[status.operation],
	]
		.filter(Boolean)
		.join(': ');

	return (
		<BranchPicker
			renderTrigger={(props) => (
				<HoverCard
					className={card.hover}
					content={<BranchCard status={status} />}
					// the list of branches is over it
					disabled={props['aria-expanded'] === true}
					side='top'
				>
					<button
						{...props}
						aria-label={label}
						className={`${styles.item} ${styles.branch}`}
						data-sensitive={
							isSensitive
								? isCompact
									? 'compact'
									: 'text'
								: undefined
						}
						type='button'
					>
						<Icon
							name={
								status.operation
									? 'alert-triangle'
									: isSensitive && !isCompact
										? 'shield-alert'
										: 'git-branch'
							}
							size='sm'
						/>
						<span className={styles.itemText}>{name}</span>
						{added > 0 && <ins>+{formatNumber(added, locale)}</ins>}
						{removed > 0 && (
							<del>−{formatNumber(removed, locale)}</del>
						)}
						{/* what has no lines to count, as an image */}
						{status.files.length > 0 && added + removed === 0 && (
							<span aria-hidden className={styles.dot} />
						)}
						{isSensitive && isCompact && (
							<span data-shield>
								<Icon name='shield-alert' size='sm' />
							</span>
						)}
					</button>
				</HoverCard>
			)}
		/>
	);
};
