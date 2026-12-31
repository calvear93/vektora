import { type AppTexts } from '../../../i18n/en.ts';
import { type GitBranch, type GitCommit } from '../../git/git.model.ts';
import { type SearchItem } from '../omnisearch.model.ts';

export interface GitHandlers {
	showCommit: (hash: string) => void;
	switchTo: (branch: string) => void;
}

/**
 * The branches of the repository, to go to one, and its last commits, to see one.
 *
 * @param branches - the branches
 * @param commits - the commits, the last first
 * @param texts - the texts of the app
 * @param locale - the language dates are written in
 * @param handlers - what is done with them
 *
 * @returns the branches, then the commits
 */
export const gitItems = (
	branches: readonly GitBranch[],
	commits: readonly GitCommit[],
	texts: AppTexts,
	locale: string,
	handlers: GitHandlers,
): SearchItem[] => {
	const { git, search } = texts;
	const day = new Intl.DateTimeFormat(locale, { dateStyle: 'medium' });

	return [
		...branches.map((branch): SearchItem => ({
			id: `branch:${branch.name}`,
			action: search.actions.switchTo,
			color: 'orange',
			detail: branch.remote ? git.remoteBranches : git.localBranches,
			disabled: branch.current,
			icon: 'git-branch',
			kind: 'branch',
			label: branch.name,
			scope: 'git',
			state: branch.current
				? { label: search.states.current, tone: 'success' }
				: undefined,
			run: () => handlers.switchTo(branch.name),
		})),
		...commits.map(({ author, date, hash, subject }): SearchItem => ({
			id: `commit:${hash}`,
			action: search.actions.see,
			color: 'orange',
			detail: [hash, author, day.format(new Date(date))].join(' · '),
			icon: 'git-commit',
			kind: 'commit',
			label: subject,
			name: hash,
			scope: 'git',
			run: () => handlers.showCommit(hash),
		})),
	];
};
