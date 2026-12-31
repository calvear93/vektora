import { atom } from 'jotai';
import { atomWithStorage } from 'jotai/utils';
import { type SaidPrompt } from '../../ipc/ipc.model.ts';
import { promptKind, type PromptKind } from './prompt-kind.model.ts';

/** How many of the last ones are held for each agent. */
const HELD = 50;

/**
 * What was asked to each agent since the app opened, the last one at the end, by the id
 * of the agent, or of the terminal where the person opened its tool.
 */
export const saidAtom = atom<Readonly<Record<string, readonly SaidPrompt[]>>>(
	{},
);

/** Holds something an agent was asked; what another agent told it is not that. */
export const saidPromptAtom = atom(null, (_get, set, prompt: SaidPrompt) => {
	if (/^(?:agent|system)$/u.test(promptKind(prompt.text))) return;

	set(saidAtom, (said) => ({
		...said,
		[prompt.id]: [...(said[prompt.id] ?? []), prompt].slice(-HELD),
	}));
});

/** Which kinds the window lists; remembered. At first, what the person wrote. */
export const promptKindsAtom = atomWithStorage<readonly PromptKind[]>(
	'vektora.prompt-kinds',
	['person'],
);

/** What was asked where. */
export type PromptScope = 'all' | 'folder' | 'session';

/** Which ones the window lists; remembered. */
export const promptScopeAtom = atomWithStorage<PromptScope>(
	'vektora.prompt-scope',
	'all',
);

/** Whether what Claude kept by itself is listed too; remembered. */
export const withClaudePromptsAtom = atomWithStorage(
	'vektora.prompts-of-claude',
	true,
);
