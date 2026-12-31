import { toast, useDialogs } from '#libs/ui-core';
import { useSetAtom } from 'jotai';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { ipc } from '../../ipc/ipc.ts';
import { openClaudeAtom } from '../agents/agents.store.ts';
import { isTabColor } from '../workspace/tabs.model.ts';
import { type Worktree } from './git.model.ts';
import { gitTurnAtom, reason } from './git.store.ts';

/** A name as a part of the one of a branch. */
const slug = (name: string) =>
	name
		.normalize('NFD')
		.replaceAll(/\p{M}/gu, '')
		.toLowerCase()
		.replaceAll(/[^\da-z]+/gu, '-')
		.replaceAll(/^-|-$/gu, '') || 'task';

/** The first name that no branch of the folders has: `agent/api-2`. */
const freeName = (name: string, worktrees: readonly Worktree[]) => {
	const taken = new Set(worktrees.map(({ branch }) => branch));
	let at = 1;

	while (taken.has(`agent/${slug(name)}-${at}`)) at++;

	return `agent/${slug(name)}-${at}`;
};

/**
 * Agents that work apart: each in a folder of its own of the same repository, on its
 * own branch, so that none steps on what another does.
 *
 * @returns what opens one, and what takes its folder away
 */
export const useWorktrees = () => {
	const texts = useAppTexts().git.worktree;
	const dialogs = useDialogs();
	const openClaude = useSetAtom(openClaudeAtom);
	const setTurn = useSetAtom(gitTurnAtom);

	/** Asks for the branch, makes its folder, and opens Claude in it. */
	const open = async ({
		color,
		folder,
		name,
	}: {
		folder: string;
		name: string;
		color?: string;
	}) => {
		try {
			const known = await ipc().git.worktrees(folder);
			const branch = await dialogs.prompt({
				confirmLabel: texts.create,
				defaultValue: freeName(name, known),
				hint: texts.nameHint,
				label: texts.name,
				required: true,
				title: texts.title,
			});

			if (!branch) return;

			const place = await ipc().git.addWorktree(folder, branch.trim());

			setTurn((now) => now + 1);
			await openClaude({
				folder: place,
				look: color && isTabColor(color) ? { color } : undefined,
			});
		} catch (error) {
			toast(reason(error), { tone: 'danger' });
		}
	};

	const remove = async (dir: string, { branch, path }: Worktree) => {
		const isSure = await dialogs.confirm({
			confirmLabel: texts.remove,
			message: texts.removeHint,
			icon: 'trash',
			title: texts.removeOf(branch ?? path),
			tone: 'danger',
		});

		if (!isSure) return;

		try {
			await ipc().git.removeWorktree(dir, path);
			toast(texts.removed, { tone: 'success' });
		} catch (error) {
			toast(reason(error), { tone: 'danger' });
		}

		setTurn((now) => now + 1);
	};

	return { open, remove };
};
