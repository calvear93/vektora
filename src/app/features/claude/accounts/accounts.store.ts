import { atom } from 'jotai';
import { errorWords } from '../../../ipc/error-words.ts';
import {
	type AccountStatus,
	type ClaudeAccount,
} from '../../../ipc/ipc.model.ts';
import { ipc } from '../../../ipc/ipc.ts';
import { configAtom, updateConfigAtom } from '../../../store/config.store.ts';
import { activeProviderAtom } from '../../agents/agents.store.ts';
import { closeSettingsAtom } from '../../settings/settings-draft.store.ts';
import { activePaneAtom, openPaneAtom } from '../../workspace/workspace.store.ts';
import { MAIN_ACCOUNT } from './accounts.model.ts';

const NONE: readonly ClaudeAccount[] = [];

/** The other accounts of Claude of the person; the main one is not among them. */
export const accountsAtom = atom<readonly ClaudeAccount[]>(
	(get) => get(configAtom)?.agents.accounts ?? NONE,
);

/** The account of the pane at hand; the main one, empty. */
export const currentAccountAtom = atom(
	(get) => get(activePaneAtom)?.launch.accountId ?? MAIN_ACCOUNT,
);

const chosenAtom = atom(MAIN_ACCOUNT);

/** The account whose settings are on show; the main one once that one is gone. */
export const shownAccountAtom = atom(
	(get) => {
		const id = get(chosenAtom);

		return get(accountsAtom).some((account) => account.id === id)
			? id
			: MAIN_ACCOUNT;
	},
	(_get, set, id: string) => set(chosenAtom, id),
);

/** What Claude said of each account, by its id, or why it could not. */
export const accountStatusesAtom = atom<
	Readonly<Record<string, AccountStatus | { problem: string }>>
>({});

/** Asks Claude who is signed in to an account. It starts it for a moment. */
export const checkAccountAtom = atom(null, async (_get, set, id: string) => {
	let said: AccountStatus | { problem: string };

	try {
		said = await ipc().claude.account(id);
	} catch (error) {
		said = { problem: errorWords(error) };
	}

	set(accountStatusesAtom, (all) => ({ ...all, [id]: said }));
});

/** Adds an account, or puts one right. */
export const saveAccountAtom = atom(null, (_get, set, account: ClaudeAccount) =>
	set(updateConfigAtom, (config) => {
		const { accounts } = config.agents;
		const isKnown = accounts.some(({ id }) => id === account.id);

		return {
			...config,
			agents: {
				...config.agents,
				accounts: isKnown
					? accounts.map((one) =>
							one.id === account.id ? account : one,
						)
					: [...accounts, account],
			},
		};
	}),
);

/** Takes an account off the list. Its folder, with all it has, stays where it is. */
export const removeAccountAtom = atom(null, (_get, set, id: string) =>
	set(updateConfigAtom, (config) => ({
		...config,
		agents: {
			...config.agents,
			accounts: config.agents.accounts.filter((one) => one.id !== id),
		},
	})),
);

/** Has Claude itself sign in to an account, in a terminal the person sees. */
export const enterAccountAtom = atom(
	null,
	async (get, set, { id, title }: { id: string; title: string }) => {
		const provider = get(activeProviderAtom);

		if (!provider) return;

		if (!(await set(closeSettingsAtom))) return;

		set(openPaneAtom, {
			id: crypto.randomUUID(),
			kind: 'terminal',
			title,
			launch: {
				...(id && { accountId: id }),
				args: ['auth', 'login'],
				command: provider.path,
			},
		});
	},
);
