import { Icon } from '#libs/ui-core';
import { useSetAtom } from 'jotai';
import { useEffect, useState } from 'react';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { showConflictAtom } from '../git/merge/merge.store.ts';
import { type GitStatus } from '../git/git.model.ts';
import { showDiffAtom } from '../git/git.store.ts';
import { readGitStatus } from '../git/git-status.ts';
import { type Pane } from '../workspace/tabs.model.ts';
import { focusPaneAtom } from '../workspace/workspace.store.ts';
import { type AgentStatus } from './agents.model.ts';
import styles from './AgentsPanel.module.css';

/** How often it is looked at while the agent works, in milliseconds. */
const LOOK = 10_000;

interface AgentChangesProps {
	pane: Pane;
	status: AgentStatus;
	/** Called before showing them: what this is in may be over them. */
	onGo?: () => void;
}

/**
 * What is changed in the folder an agent works in, and on which branch: pressed, the
 * changes are shown. It is the folder that is told, not who changed it: two agents in
 * the same one share what it says.
 *
 * @param props - agent changes props
 *
 * @returns agent changes; nothing when nothing is changed
 */
export const AgentChanges = ({ onGo, pane, status }: AgentChangesProps) => {
	const texts = useAppTexts().agents;
	const showDiff = useSetAtom(showDiffAtom);
	const showConflict = useSetAtom(showConflictAtom);
	const focusPane = useSetAtom(focusPaneAtom);
	const [git, setGit] = useState<GitStatus | null>(null);
	const folder = pane.cwd ?? pane.launch.cwd;
	const isWorking = status === 'working';

	// read when it stops too: that is when the person looks
	useEffect(() => {
		if (!folder) return;

		let isCurrent = true;
		const read = () => {
			if (document.hidden) return;

			void readGitStatus(folder, { maxAge: 2000 })
				.then((next) => {
					if (isCurrent) setGit(next);
				})
				.catch(() => undefined);
		};

		read();

		const timer = isWorking ? setInterval(read, LOOK) : undefined;

		window.addEventListener('focus', read);

		return () => {
			isCurrent = false;
			clearInterval(timer);
			window.removeEventListener('focus', read);
		};
	}, [folder, isWorking, status]);

	const first = git?.files.at(0);

	if (!git || !first) return null;

	const review = () => {
		const conflict = git.files.find((file) => file.conflict);

		onGo?.();
		// the folder of what is shown is the one of the current pane
		focusPane(pane.id);
		if (conflict)
			return showConflict({ dir: git.root, path: conflict.path });

		showDiff({
			dir: git.root,
			originalPath: first.originalPath,
			path: first.path,
			source: first.unstaged ? 'unstaged' : 'staged',
		});
	};

	return (
		<button
			className={styles.changes}
			onClick={review}
			title={texts.reviewHint}
			type='button'
		>
			<Icon name='git-branch' size='sm' />
			<span className={styles.changesBranch}>{git.branch}</span>
			<span>{texts.changed(git.files.length)}</span>
		</button>
	);
};
