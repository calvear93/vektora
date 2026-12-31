import { toast, useDialogs } from '#libs/ui-core';
import { useAtom, useAtomValue, useSetAtom } from 'jotai';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { ipc } from '../../ipc/ipc.ts';
import { MENU_ICONS } from '../menus/menu-icons.ts';
import { type MenuItem } from '../menus/menu.model.ts';
import { isRefName, withoutRemote } from './branch.model.ts';
import {
	type GitAction,
	type GitBranch,
	type GitStash,
	type GitStatus,
	type PullHow,
	syncStep,
} from './git.model.ts';
import { gitSyncAtom, syncKnownAtom } from './git-sync.store.ts';
import { gitRunAtom, gitViewAtom, reason } from './git.store.ts';
import { useSwitchBranch } from './switch-branch.hook.ts';

/**
 * What a person does with the repository of the current pane, each with its question
 * when it sends something, or loses something that cannot be brought back.
 *
 * @returns the actions
 */
export const useGitActions = () => {
	const texts = useAppTexts().git;
	const dialogs = useDialogs();
	const status = useAtomValue(gitViewAtom)?.status;
	const run = useSetAtom(gitRunAtom);
	const runSync = useSetAtom(gitSyncAtom);
	const [isSyncKnown, setSyncKnown] = useAtom(syncKnownAtom);
	const switchTo = useSwitchBranch();
	const branch = status?.branch ?? texts.noBranch;

	const act = (action: GitAction, done?: string) =>
		run({
			done,
			isRemote: ['fetch', 'fetchAll', 'pull'].includes(action.kind),
			run: (dir) => ipc().git.act(dir, action),
		});

	/** Asks for the name of a branch or a tag, until git would take it. */
	const askName = (title: string, label: string, defaultValue?: string) =>
		dialogs.prompt({
			confirmLabel: title,
			defaultValue,
			label,
			required: true,
			title,
			validate: (name) =>
				name === '' || isRefName(name) ? undefined : texts.badName,
		});

	const pullWith = (how: PullHow) => act({ how, kind: 'pull' }, texts.pulled);

	/** Asks how to join what both sides have. */
	const askHow = ({ ahead, behind }: Pick<GitStatus, 'ahead' | 'behind'>) =>
		dialogs.choose<PullHow>({
			message: texts.divergedMessage(ahead, behind),
			title: texts.divergedTitle(branch),
			options: [
				{
					description: texts.pullMergeHint,
					icon: 'git-merge',
					label: texts.pullMerge,
					value: 'merge',
				},
				{
					description: texts.pullRebaseHint,
					icon: 'git-commit',
					label: texts.pullRebase,
					value: 'rebase',
				},
			],
		});

	const pull = async () => {
		// only behind: it moves forward, and there is nothing to decide
		if (!status || status.ahead === 0 || status.behind === 0)
			return pullWith('ff');

		const how = await askHow(status);

		return how ? pullWith(how) : false;
	};

	const push = async () => {
		if (!status) return false;

		const isPublished = status.upstream !== null;
		const isSure = await dialogs.confirm({
			confirmLabel: isPublished ? texts.push : texts.publish,
			message: texts.pushMessage(status.ahead, status.upstream ?? ''),
			icon: 'arrow-up',
			title: isPublished
				? texts.pushTitle(branch)
				: texts.publishTitle(branch),
		});

		return isSure
			? run({
					done: isPublished ? texts.pushed : texts.published,
					isRemote: true,
					run: (dir) => ipc().git.push(dir),
				})
			: false;
	};

	const fetch = () => act({ kind: 'fetch' }, texts.fetched);

	/** Brings and then sends. The first time, it is said that it does both. */
	const syncBoth = async () => {
		if (!status || status.detached) return false;
		// one that follows none has nothing to bring: it is published
		if (status.upstream === null) return push();

		if (!isSyncKnown) {
			const answer = await dialogs.choose<'always' | 'once'>({
				message: texts.syncMessage(status.upstream),
				title: texts.syncTitle(branch),
				options: [
					{
						icon: 'refresh',
						label: texts.sync,
						value: 'once',
					},
					{
						description: texts.syncAlwaysHint,
						icon: 'check',
						label: texts.syncAlways,
						value: 'always',
					},
				],
			});

			if (!answer) return false;
			if (answer === 'always') setSyncKnown(true);
		}

		return runSync({ askHow, done: texts.synced });
	};

	return {
		act,
		fetch,
		fetchAll: () => act({ kind: 'fetchAll' }, texts.fetchedAll),
		pull,
		pullWith,
		push,
		switchTo,
		syncBoth,
		/** Changes the last commit: its message, and what is staged goes in. */
		amend: async () => {
			const before = await ipc()
				.git.message(status?.root ?? '')
				.catch((error: unknown) => {
					toast(reason(error), { tone: 'danger' });

					return undefined;
				});

			if (before === undefined) return;

			const message = await dialogs.prompt({
				confirmLabel: texts.amend,
				defaultValue: before,
				label: texts.message,
				message: texts.amendMessage,
				multiline: true,
				required: true,
				title: texts.amendTitle,
			});

			if (message) void act({ kind: 'amend', message }, texts.amended);
		},
		cherryPick: (hash: string) =>
			void act({ hash, kind: 'cherryPick' }, texts.cherryPicked),
		copy: async (text: string) => {
			try {
				await navigator.clipboard.writeText(text);
				toast(texts.copied(text), { tone: 'success' });
			} catch (error) {
				toast(reason(error), { tone: 'danger' });
			}
		},
		/** Makes a branch and goes to it: from where it is, or from what is named. */
		create: async (from?: string, isFrom = '') => {
			const name = await askName(
				isFrom ? texts.branchFrom(isFrom) : texts.newBranch,
				texts.newBranchName,
			);

			if (!name) return;
			if (from)
				void act({ from, kind: 'branch', name }, texts.switched(name));
			else
				void run({
					done: texts.switched(name),
					run: (dir) => ipc().git.createBranch(dir, name),
				});
		},
		deleteBranch: async ({ name }: GitBranch) => {
			const isSure = await dialogs.confirm({
				confirmLabel: texts.deleteBranch,
				message: texts.deleteMessage,
				icon: 'trash',
				title: texts.deleteTitle(name),
				tone: 'danger',
			});

			if (isSure) void act({ kind: 'delete', name }, texts.deleted(name));
		},
		dropStash: async ({ index, message }: GitStash) => {
			const isSure = await dialogs.confirm({
				confirmLabel: texts.stashDrop,
				message: texts.discardMessage,
				icon: 'trash',
				title: texts.stashDropTitle(message),
				tone: 'danger',
			});

			if (isSure) void act({ index, kind: 'stashDrop' });
		},
		merge: async (name: string) => {
			const isSure = await dialogs.confirm({
				confirmLabel: texts.merge,
				message: texts.mergeMessage,
				icon: 'git-merge',
				title: texts.mergeTitle(name, branch),
			});

			if (isSure) void act({ kind: 'merge', name }, texts.merged(name));
		},
		rebase: async (name: string) => {
			const isSure = await dialogs.confirm({
				confirmLabel: texts.rebase,
				message: texts.rebaseMessage(name),
				icon: 'git-branch',
				title: texts.rebaseTitle(branch, name),
			});

			if (isSure) void act({ kind: 'rebase', name }, texts.rebased(name));
		},
		rename: async ({ name }: GitBranch) => {
			const to = await askName(texts.rename, texts.newBranchName, name);

			if (to && to !== name)
				void act({ from: name, kind: 'rename', to }, texts.renamed(to));
		},
		revert: async (hash: string, subject: string) => {
			const isSure = await dialogs.confirm({
				confirmLabel: texts.revert,
				message: texts.revertMessage,
				icon: 'undo',
				title: texts.revertTitle(subject),
			});

			if (isSure) void act({ hash, kind: 'revert' }, texts.reverted);
		},
		stash: async () => {
			const name = await dialogs.prompt({
				confirmLabel: texts.stash,
				label: texts.stashName,
				icon: 'archive',
				title: texts.stashTitle,
			});

			if (name !== undefined)
				void run({
					done: texts.stashDone,
					run: (dir) => ipc().git.stash(dir, name || undefined),
				});
		},
		/** What is worth doing with the remote now. */
		sync: () => {
			const step = status ? syncStep(status) : 'fetch';

			if (step === 'pull') return pull();

			return step === 'fetch' ? fetch() : push();
		},
		tag: async (hash: string) => {
			const name = await askName(texts.tag, texts.tagName);

			if (name) void act({ hash, kind: 'tag', name }, texts.tagged(name));
		},
	};
};

export type GitActions = ReturnType<typeof useGitActions>;

/**
 * What can be done with a branch, as the items of its menu.
 *
 * @param branch - the branch
 * @param current - the branch the folder is on; `null` when on none
 * @param texts - the texts of git
 * @param actions - what the items do
 *
 * @returns the items
 */
export const branchMenu = (
	branch: GitBranch,
	current: string | null,
	texts: ReturnType<typeof useAppTexts>['git'],
	actions: GitActions,
): MenuItem[] => {
	const { name } = branch;
	const other = !branch.current;

	return [
		{
			id: 'switch',
			disabled: branch.current,
			icon: MENU_ICONS.goTo,
			label: texts.switchBranch,
			onSelect: () => void actions.switchTo(name),
		},
		{ type: 'separator' },
		{
			id: 'branch',
			icon: MENU_ICONS.newBranch,
			label: texts.branchFromHere,
			onSelect: () => void actions.create(name, name),
		},
		{ type: 'separator' },
		...(branch.remote
			? []
			: ([
					{
						id: 'rename',
						icon: MENU_ICONS.rename,
						label: texts.rename,
						onSelect: () => void actions.rename(branch),
					},
				] satisfies MenuItem[])),
		{
			id: 'copy',
			icon: MENU_ICONS.copy,
			label: texts.copyName,
			onSelect: () => void actions.copy(name),
		},
		...(other && current
			? ([
					{ type: 'separator' },
					{
						id: 'merge',
						icon: MENU_ICONS.merge,
						label: texts.mergeInto(current),
						onSelect: () => void actions.merge(name),
					},
					{
						id: 'rebase',
						icon: MENU_ICONS.rebase,
						label: texts.rebaseOnto(current, name),
						onSelect: () => void actions.rebase(name),
					},
				] satisfies MenuItem[])
			: []),
		...(branch.remote
			? []
			: ([
					{ type: 'separator' },
					{
						id: 'delete',
						disabled: branch.current,
						icon: MENU_ICONS.remove,
						label: texts.deleteBranch,
						tone: 'danger',
						onSelect: () => void actions.deleteBranch(branch),
					},
				] satisfies MenuItem[])),
	];
};

/** The branch a remote one is followed by, for who names it. */
export const shortName = ({ name, remote }: GitBranch) =>
	remote ? withoutRemote(name) : name;
