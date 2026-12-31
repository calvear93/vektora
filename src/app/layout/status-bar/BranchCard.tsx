import { Icon } from '#libs/ui-core';
import { CommitCard } from '../../features/git/CommitCard.tsx';
import { useSensitive } from '../../features/git/sensitive.hook.ts';
import { type GitStatus } from '../../features/git/git.model.ts';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import styles from './StatusBar.module.css';

export interface BranchCardProps {
	status: GitStatus;
}

/**
 * Where the branch of the folder is: what it follows and how far from it, what is not in a
 * commit yet, and its last commit.
 *
 * @param props - branch card props
 *
 * @returns branch card
 */
export const BranchCard = ({ status }: BranchCardProps) => {
	const texts = useAppTexts();
	const isSensitive = useSensitive();
	const { ahead, behind, branch, files, head, root, upstream } = status;

	return (
		<div>
			<div className={styles.branchCard}>
				<p>
					<Icon name='git-branch' size='sm' />
					<strong>{branch ?? texts.git.detached}</strong>
					{upstream && <span>{`→ ${upstream}`}</span>}
				</p>
				<p>
					{upstream
						? texts.git.cardSync(ahead, behind)
						: texts.git.cardNoUpstream}
				</p>
				<p>{texts.git.cardPending(files.length)}</p>
				{isSensitive(branch) && (
					<p className={styles.warning}>
						<Icon name='shield-alert' size='sm' />
						{texts.git.sensitiveBranch}
					</p>
				)}
			</div>
			{head && <CommitCard commit={{ hash: head }} dir={root} />}
		</div>
	);
};
