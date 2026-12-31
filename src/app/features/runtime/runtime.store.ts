import { atom } from 'jotai';
import { type ShellRuntime } from '../../ipc/ipc.model.ts';
import { ipc } from '../../ipc/ipc.ts';
import { getSession } from '../terminal/terminal.registry.ts';

/** What each terminal runs its code with, by its pane: the last that is known. */
export const runtimesAtom = atom<Readonly<Record<string, ShellRuntime>>>({});

/** Where a terminal is, to ask what it runs there. */
interface Question {
	paneId: string;
	folder?: string;
}

/** The panes that are being asked about, and what was asked meanwhile. */
const asking = new Map<string, Question | undefined>();

/**
 * Asks what a terminal runs its code with. Each one is asked one thing at a time: of
 * what comes meanwhile only the last is asked after, and what was known stays on show.
 */
export const askRuntimeAtom = atom(null, async (get, set, first: Question) => {
	const { paneId } = first;

	if (asking.has(paneId)) return void asking.set(paneId, first);

	let next: Question | undefined = first;

	while (next) {
		const pty = getSession(paneId)?.pty;

		// it did not start yet, or it ended
		if (pty === undefined) break;

		asking.set(paneId, undefined);

		const found: ShellRuntime | null = await ipc()
			.ptyRuntime(pty, next.folder)
			.catch(() => null);

		next = asking.get(paneId);
		// the answer to what is no longer asked is not shown
		if (next) continue;

		const { [paneId]: _, ...others } = get(runtimesAtom);

		set(runtimesAtom, found ? { ...others, [paneId]: found } : others);
	}

	asking.delete(paneId);
});
