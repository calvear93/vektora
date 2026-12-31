import { useAtomValue } from 'jotai';
import { useCallback, useEffect, useState } from 'react';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import { type HarnessCommand } from '../../../ipc/ipc.model.ts';
import { ipc } from '../../../ipc/ipc.ts';
import { configOf } from '../../../store/config.store.ts';
import { useMentions } from '../../suggest/mentions.hook.ts';
import { type Mention } from '../../suggest/mentions.model.ts';
import { type Pane } from '../../workspace/tabs.model.ts';
import { CLAUDE } from '../agents.model.ts';
import { harnessOfPane } from '../agent-look.hook.ts';
import { harnessesAtom } from '../agents.store.ts';
import { liveControls } from '../bar/agent-bar.model.ts';
import { bestOf, type Token } from './composer.model.ts';

/** How many are offered at once. */
const OFFERED = 40;

/** What a folder holds, read once each time it is asked for. */
const useRead = <Held>(
	isWanted: boolean,
	folder: string | undefined,
	read: (folder: string) => Promise<Held[]>,
) => {
	const [held, setHeld] = useState<{ folder: string; items: Held[] }>();

	useEffect(() => {
		if (!isWanted || !folder) return;

		let isGone = false;

		void read(folder)
			.catch(() => [])
			.then((items) => {
				if (!isGone) setHeld({ folder, items });
			});

		return () => {
			isGone = true;
		};
	}, [folder, isWanted, read]);

	return held?.folder === folder ? (held?.items ?? []) : [];
};

/**
 * What is offered while a file or a command is being named in a message: the files and
 * folders of where the agent works, and the commands and skills it knows.
 *
 * @param token - what is being named
 * @param pane - the pane of the agent
 * @param cwd - the folder it works in
 * @param isClaude - whether it is Claude
 *
 * @returns the ones that go with it, the best first
 */
export const useOffers = (
	token: Token | undefined,
	pane: Pane,
	cwd: string | undefined,
	isClaude: boolean,
): Mention[] => {
	const texts = useAppTexts().agentBar;
	const providerId = pane.agent?.providerId ?? CLAUDE;
	const profile = useAtomValue(configOf('providers'))?.providers.find(
		({ id }) => id === providerId,
	);
	const harness = harnessOfPane(
		useAtomValue(harnessesAtom),
		pane.agent && pane,
	);
	const mentions = useMentions(
		token?.kind === 'file' ? token.query : undefined,
		cwd,
	);
	const { accountId } = pane.launch;
	const readCommands = useCallback(
		(folder: string) => ipc().claude.commands(folder, accountId),
		[accountId],
	);
	const known = useRead(
		token?.kind === 'command' && isClaude,
		cwd,
		readCommands,
	);

	if (!token) return [];

	if (token.kind === 'file') return mentions;

	const own = (liveControls(profile)?.actions ?? []).map(
		(action): HarnessCommand => ({
			argumentHint: '',
			description: texts.actionOf[action] ?? '',
			featured: false,
			name: action.replace(/^\//u, ''),
			provider: providerId,
		}),
	);
	const commands = [
		...(harness?.commands.filter(
			({ provider }) => provider === providerId,
		) ?? []),
		...known,
		...own,
	];
	const names = new Set<string>();

	return bestOf(
		commands.filter(
			({ name }) => !names.has(name) && Boolean(names.add(name)),
		),
		token.query,
		({ name }) => name,
		OFFERED,
	).map(({ argumentHint, description, name }): Mention => ({
		id: `command:${name}`,
		about: description || undefined,
		insert: `/${name} `,
		kind: 'command',
		name: `/${name}`,
		sign: argumentHint || undefined,
	}));
};
