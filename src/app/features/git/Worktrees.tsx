import { Button, Icon } from '#libs/ui-core';
import { useAtomValue, useSetAtom } from 'jotai';
import { useEffect, useState } from 'react';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { ipc } from '../../ipc/ipc.ts';
import { activeProviderAtom, openClaudeAtom } from '../agents/agents.store.ts';
import { nativePath } from '../files/files.model.ts';
import { openTerminalAtom } from '../workspace/workspace.store.ts';
import { fileName, type Worktree } from './git.model.ts';
import { gitTurnAtom } from './git.store.ts';
import { useWorktrees } from './worktree.hook.ts';
import styles from './GitPanel.module.css';

/**
 * The folders the repository is worked on in at once, when there is more than one.
 *
 * @param props - worktrees props
 * @param props.root - the repository
 *
 * @returns worktrees; nothing when there is only the usual folder
 */
export const Worktrees = ({ root }: { root: string }) => {
	const texts = useAppTexts().git.worktree;
	const turn = useAtomValue(gitTurnAtom);
	const provider = useAtomValue(activeProviderAtom);
	const openClaude = useSetAtom(openClaudeAtom);
	const openTerminal = useSetAtom(openTerminalAtom);
	const { remove } = useWorktrees();
	const [all, setAll] = useState<Worktree[]>([]);

	useEffect(() => {
		let isCurrent = true;

		void ipc()
			.git.worktrees(root)
			.then(
				(next) => {
					if (isCurrent) setAll(next);
				},
				() => undefined,
			);

		return () => {
			isCurrent = false;
		};
	}, [root, turn]);

	if (all.length < 2) return null;

	return (
		<section aria-label={texts.list} className={styles.section}>
			<h3 className={styles.heading}>
				{texts.list}
				<span className={styles.count}>{all.length}</span>
			</h3>
			<ul className={styles.files}>
				{all.map((worktree) => {
					const name = worktree.branch ?? fileName(worktree.path);

					return (
						<li className={styles.file} key={worktree.path}>
							<button
								aria-current={worktree.isCurrent || undefined}
								className={`${styles.fileOpen} ${styles.stashName}`}
								disabled={worktree.isGone}
								onClick={() =>
									openTerminal(
										undefined,
										nativePath(worktree.path),
									)
								}
								title={`${texts.terminal}\n${nativePath(worktree.path)}`}
								type='button'
							>
								<Icon
									name={
										worktree.isCurrent
											? 'check'
											: 'git-branch'
									}
									size='sm'
								/>
								<span className={styles.subject}>{name}</span>
							</button>
							<span className={styles.fileActions}>
								{!worktree.isMain && (
									<Button
										icon='trash'
										iconOnly
										onClick={() =>
											void remove(root, worktree)
										}
										size='sm'
										variant='ghost'
									>
										{texts.removeOf(name)}
									</Button>
								)}
								<Button
									disabled={!provider || worktree.isGone}
									icon='play'
									iconOnly
									onClick={() =>
										void openClaude({
											folder: worktree.path,
										})
									}
									size='sm'
									variant='ghost'
								>
									{texts.claudeIn(name)}
								</Button>
							</span>
						</li>
					);
				})}
			</ul>
		</section>
	);
};
