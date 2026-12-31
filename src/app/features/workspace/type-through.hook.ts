import { useStore } from 'jotai';
import { useEffect } from 'react';
import { configAtom } from '../../store/config.store.ts';
import { toldPanesAtom } from '../agents/agents.store.ts';
import { getSession } from '../terminal/terminal.registry.ts';
import { isForTerminal } from '../terminal/type-through.ts';
import { mainTab } from './tabs.model.ts';
import { activePaneAtom, workspaceAtom } from './workspace.store.ts';

/** The bars around what is worked on. */
const BARS =
	'[data-status-bar], header[data-tauri-drag-region], [data-bar-strip], [data-rail]';

/**
 * Sends to the terminal on show what is written with the keyboard on nothing that is
 * written in: the current one, or the agent beside the file that is being read.
 */
export const useTypeThrough = () => {
	const store = useStore();

	useEffect(() => {
		const shown = (paneId: string) =>
			getSession(paneId)?.element.checkVisibility() ?? false;

		/** Who gets it: nobody that is out of sight. */
		const target = () => {
			const active = store.get(activePaneAtom);

			if (active && shown(active.id)) return active.id;

			const agents = store.get(toldPanesAtom);
			const beside = (
				mainTab(store.get(workspaceAtom))?.panes ?? []
			).filter(({ id }) => shown(id));

			return (
				beside.find(({ id }) =>
					agents.some((agent) => agent.id === id),
				) ?? beside[0]
			)?.id;
		};
		// heard last, once whoever has the keyboard has passed the key over; what the
		// key writes goes to the field that has it by then
		const write = (event: KeyboardEvent) => {
			if (
				store.get(configAtom)?.agents.typeThrough === false ||
				!isForTerminal(event, document.activeElement)
			)
				return;

			const paneId = target();

			if (paneId) getSession(paneId)?.focus();
		};

		// a press on a button of the bars does not take it from the terminal: Enter goes
		// on being for the agent, and not for the button once more
		const press = (event: MouseEvent) => {
			const pressed = event.target;

			if (
				pressed instanceof Element &&
				pressed.closest('button') &&
				pressed.closest(BARS) &&
				document.activeElement?.closest('[data-pane]')
			)
				event.preventDefault();
		};

		globalThis.addEventListener('keydown', write);
		globalThis.addEventListener('mousedown', press);

		return () => {
			globalThis.removeEventListener('keydown', write);
			globalThis.removeEventListener('mousedown', press);
		};
	}, [store]);
};
