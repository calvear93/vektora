import { Button } from '#libs/ui-core';
import { useAtomValue, useSetAtom } from 'jotai';
import { Children, type ReactNode } from 'react';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { type Harness } from '../../ipc/ipc.model.ts';
import { entryMode } from '../claude/access.model.ts';
import { configOf } from '../../store/config.store.ts';
import { ModeMark } from './bar/SessionMark.tsx';
import { showMenu } from '../menus/menu.model.ts';
import { type useSortable } from '../sortable/sortable.hook.ts';
import { isTabColor } from '../workspace/tabs.model.ts';
import { colorProps } from '../workspace/tabs/tab-color.model.ts';
import {
	canOpenAgentAtom,
	pinnedHarnessesAtom,
	startAgentAtom,
	togglePinAtom,
} from './agents.store.ts';
import { openAgentsBoardAtom } from './board/agents-board.store.ts';
import { useHarnessMenu } from './harness-menu.hook.tsx';
import { HarnessMark } from './HarnessMark.tsx';
import styles from './AgentsPanel.module.css';
import open from './open/OpenAgents.module.css';

interface HarnessRowProps {
	harness: Harness;
	/** How many of its agents are open now. */
	running: number;
	/** How its place is changed, for a pinned one that can be dragged. */
	sortable?: ReturnType<typeof useSortable>;
	/** Its agents, listed under it. */
	children?: ReactNode;
}

/**
 * A harness at hand, in a line: one press starts an agent in it, and its name opens all
 * there is to know of it. A pinned one is dragged by its name among the others.
 *
 * @param props - harness row props
 *
 * @returns harness row
 */
export const HarnessRow = ({
	children,
	harness,
	running,
	sortable,
}: HarnessRowProps) => {
	const { agentBar, agents: texts } = useAppTexts();
	const startAgent = useSetAtom(startAgentAtom);
	const canOpen = useAtomValue(canOpenAgentAtom);
	const isPinned = useAtomValue(pinnedHarnessesAtom).includes(harness.id);
	const togglePin = useSetAtom(togglePinAtom);
	const openBoard = useSetAtom(openAgentsBoardAtom);
	const menu = useHarnessMenu();
	const mode = entryMode(
		useAtomValue(configOf('agents'))?.agents.access[harness.path]?.mode,
	);

	return (
		<li
			className={styles.harness}
			{...colorProps(
				isTabColor(harness.color) ? harness.color : undefined,
			)}
			{...sortable?.item(harness.id)}
			onContextMenu={(event) => {
				// an agent of it has a menu of its own
				if (!event.defaultPrevented)
					showMenu(event, menu(harness), { label: harness.name });
			}}
		>
			<div className={styles.harnessHead}>
				<button
					className={styles.harnessTitle}
					onClick={() => openBoard(harness.id)}
					type='button'
					{...sortable?.handle(harness.id)}
				>
					<HarnessMark harness={harness} />
					<span className={styles.harnessName} title={harness.path}>
						{harness.name}
					</span>
					{mode && (
						<span
							className={styles.entryMode}
							title={texts.entersIn(agentBar.modes[mode] ?? mode)}
						>
							<ModeMark mode={mode} />
						</span>
					)}
					{running > 0 && (
						<span
							className={styles.running}
							title={texts.openCount(running)}
						>
							{running}
						</span>
					)}
				</button>
				<Button
					aria-pressed={isPinned}
					className={styles.pin}
					icon='pin'
					iconOnly
					onClick={() => void togglePin(harness.id)}
					size='sm'
					title={isPinned ? texts.unpin : texts.pin}
					variant='ghost'
				>
					{texts.pinOf(harness.name)}
				</Button>
				<Button
					disabled={!canOpen}
					icon='play'
					iconOnly
					onClick={() => void startAgent({ harness })}
					size='sm'
					title={texts.start}
					variant='ghost'
				>
					{texts.startOf(harness.name)}
				</Button>
			</div>
			{Children.count(children) > 0 && children && (
				<ul className={open.rows}>{children}</ul>
			)}
		</li>
	);
};
