import { useAtomValue, useSetAtom } from 'jotai';
import { useEffect } from 'react';
import { configOf } from '../../store/config.store.ts';
import { TerminalView } from '../terminal/TerminalView.tsx';
import {
	dropKeptShellsAtom,
	dropSpareShellAtom,
	prepareShellAtom,
	spareShellAtom,
	workspaceAtom,
} from './workspace.store.ts';
import styles from './SpareShell.module.css';

/** How long an agent is looked at before a shell is started behind it: it starts first. */
const DWELL = 4000;

export interface SpareShellProps {
	/** Whether the agent is the one being used. */
	isActive: boolean;
	/** The pane of the agent. */
	paneId: string;
}

/**
 * The shell that waits behind an agent, started and out of sight, with the size it will
 * have. There is one for the window, behind the agent that is used.
 *
 * @param props - spare shell props
 *
 * @returns spare shell; nothing behind the other agents
 */
export const SpareShell = ({ isActive, paneId }: SpareShellProps) => {
	const agents = useAtomValue(configOf('agents'))?.agents;
	const prepare = useSetAtom(prepareShellAtom);
	const spare = useAtomValue(spareShellAtom);
	const isWanted = isActive && agents?.shellAfterExit === true;

	useEffect(() => {
		if (!isWanted) return;

		const timer = setTimeout(() => prepare(paneId), DWELL);

		return () => clearTimeout(timer);
	}, [isWanted, paneId, prepare]);

	return (
		spare?.behind === paneId && (
			<div aria-hidden className={styles.root} data-spare-shell inert>
				<TerminalView isActive={false} isEmbedded pane={spare.pane} />
			</div>
		)
	);
};

/** Ends the shells that wait once the agent they were behind is closed with its pane. */
export const useSpareShell = () => {
	const { tabs } = useAtomValue(workspaceAtom);
	const spare = useAtomValue(spareShellAtom);
	const drop = useSetAtom(dropSpareShellAtom);
	const dropKept = useSetAtom(dropKeptShellsAtom);
	const isLeft =
		spare !== null &&
		!tabs.some(({ panes }) => panes.some(({ id }) => id === spare.behind));

	useEffect(() => {
		if (isLeft) drop();
	}, [drop, isLeft]);

	useEffect(() => dropKept(), [dropKept, tabs]);
};
