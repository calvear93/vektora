/*
 * What suggests in each terminal, by its pane. It is made when its shell first says where
 * its prompt ends, and goes with the terminal.
 */
import { type CompletionConfig } from '../../../ipc/ipc.model.ts';
import { ipc } from '../../../ipc/ipc.ts';
import { shellKind } from '../../drop/drop.model.ts';
import { getSession } from '../terminal.registry.ts';
import { type Completer, type Completion, createCompleter } from './completer.ts';

const completers = new Map<string, Completer>();

interface Terminal {
	/** What the terminal runs. */
	command: string;
	config: () => CompletionConfig | undefined;
	isOpenKey: (event: KeyboardEvent) => boolean;
	tell: (completion: Completion | undefined) => void;
}

/** The folder its shell says it is in; nothing for one the system is asked about. */
const folderOf = (paneId: string) => getSession(paneId)?.folder;

/** What suggests in a terminal, when there is one or it can be made. */
export function completerOf(
	paneId: string,
	create: () => Terminal,
): Completer;
export function completerOf(paneId: string): Completer | undefined;
export function completerOf(paneId: string, create?: () => Terminal) {
	const held = completers.get(paneId);

	if (held || !create) return held;

	const { command, ...options } = create();
	const completer = createCompleter({
		...options,
		ask: (sources, word) => {
			const id = getSession(paneId)?.pty;

			return id === undefined
				? Promise.resolve({})
				: ipc().completeLine(id, {
						folder: folderOf(paneId),
						sources,
						word,
					});
		},
		send: (keys) => getSession(paneId)?.type(keys),
		shell: shellKind(command),
	});

	completers.set(paneId, completer);
	// a pane that is closed takes what suggests in it along
	for (const id of completers.keys())
		if (id !== paneId && !getSession(id)) completers.delete(id);

	return completer;
}

/**
 * Has a line that was run kept for its folder, when the settings say so.
 *
 * @param paneId - the terminal
 * @param line - the line
 */
export const rememberLine = (paneId: string, line: string) => {
	const id = getSession(paneId)?.pty;

	// only where lines are read at a prompt: what is typed into a program never is
	if (id === undefined || !completers.has(paneId)) return;

	void ipc()
		.completeRemember(id, line, folderOf(paneId))
		.catch(() => undefined);
};
