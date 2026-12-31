import { useAtomValue } from 'jotai';
import { shownTabsAtom } from '../../layout/layout.store.ts';
import { startedBehindAtom } from '../claude/drive/drive.store.ts';
import { getSession } from '../terminal/terminal.registry.ts';
import { TerminalView } from '../terminal/TerminalView.tsx';
import { workspaceAtom } from '../workspace/workspace.store.ts';
import { isLive, stepRun } from './flow-run.model.ts';
import { flowRunsAtom, flowSelectionAtom } from './flows.store.ts';
import styles from './FlowView.module.css';

/**
 * The terminals of the agents of the flows that run and are not on show, and the ones
 * Claude opened behind. A terminal
 * starts its process when it is first put on the page, and the tab of a step opens
 * behind the others: here it is put on the page out of sight, at a size a program
 * can draw in, so that the step starts without the person going to it. Going to its
 * tab, or choosing it in the view of its flow, shows the same terminal there.
 *
 * @returns flow terminals
 */
export const FlowTerminals = () => {
	const runs = useAtomValue(flowRunsAtom);
	const selection = useAtomValue(flowSelectionAtom);
	const { tabs } = useAtomValue(workspaceAtom);
	const onShow = useAtomValue(shownTabsAtom);
	const startedBehind = useAtomValue(startedBehindAtom);
	const active = tabs.filter(({ id }) => onShow.includes(id));
	// the view of a flow shows the terminal of the step chosen in it
	const shown = new Set(
		active
			.flatMap(({ panes }) => panes)
			.flatMap(({ flowId }) => {
				const stepId = flowId && selection[flowId];
				const paneId = stepId && stepRun(runs[flowId], stepId).paneId;

				return paneId ? [paneId] : [];
			}),
	);
	const wanted = new Set(
		Object.values(runs)
			.filter(isLive)
			.flatMap(({ steps }) => Object.values(steps))
			.flatMap(({ paneId }) => (paneId ? [paneId] : [])),
	);
	const hidden = tabs
		.filter(({ id }) => !onShow.includes(id))
		.flatMap(({ panes }) => panes)
		.filter(
			({ id }) =>
				(wanted.has(id) || startedBehind.has(id)) &&
				!shown.has(id) &&
				// one that started goes on by itself: put here again at each change of
				// tab, its program would be told another size, and back
				!getSession(id)?.isStarted,
		);

	return (
		<div aria-hidden className={styles.backstage} inert>
			{hidden.map((pane) => (
				<div key={pane.id}>
					<TerminalView isActive={false} isEmbedded pane={pane} />
				</div>
			))}
		</div>
	);
};
