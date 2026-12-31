import { useAtom, useAtomValue } from 'jotai';
import { type ComponentType } from 'react';
import { useCompactGit } from '../../features/git/sensitive.hook.ts';
import { showMenu } from '../../features/menus/menu.model.ts';
import { activePaneAtom } from '../../features/workspace/workspace.store.ts';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { AgentsButton } from './AgentsButton.tsx';
import { BranchButton } from './BranchButton.tsx';
import { ClaudeLink } from './ClaudeLink.tsx';
import { ContextButton } from './ContextButton.tsx';
import { DocumentStatus } from './DocumentStatus.tsx';
import { EnvironmentButton } from './EnvironmentButton.tsx';
import { ExportsButton } from './ExportsButton.tsx';
import { LastCommandStatus } from './LastCommandStatus.tsx';
import { NextTask } from './NextTask.tsx';
import { NoticesButton } from './NoticesButton.tsx';
import { PerformanceButton } from './PerformanceButton.tsx';
import { PortsButton } from './PortsButton.tsx';
import { RuntimeButton } from './RuntimeButton.tsx';
import { ShellStatus } from './ShellStatus.tsx';
import {
	hiddenStatusAtom,
	STATUS_ICONS,
	STATUS_ITEMS,
	type StatusItem,
} from './status-items.store.ts';
import { SessionStatus } from './SessionStatus.tsx';
import { SyncStatus } from './SyncStatus.tsx';
import { UsageButton } from './UsageButton.tsx';
import { WordCount } from './WordCount.tsx';
import { ZoomControl } from './ZoomControl.tsx';
import { useStatusLook } from './status-look.hook.ts';
import styles from './StatusBar.module.css';

type Shown = ReadonlyArray<[StatusItem, ComponentType]>;

/** What tells of the current terminal, beside its branch. */
const HERE: Shown = [
	['shell', ShellStatus],
	['runtime', RuntimeButton],
	['command', LastCommandStatus],
	['ports', PortsButton],
];

/** What goes at the end of the bar, each thing with those it goes with. */
const AT_END: readonly Shown[] = [
	[
		['document', DocumentStatus],
		['words', WordCount],
	],
	[
		['environment', EnvironmentButton],
		['task', NextTask],
	],
	[
		['session', SessionStatus],
		['context', ContextButton],
		['usage', UsageButton],
	],
	[['agents', AgentsButton]],
	[['exports', ExportsButton]],
	[['performance', PerformanceButton]],
	[
		['zoom', ZoomControl],
		['claude', ClaudeLink],
		['notices', NoticesButton],
	],
];

/**
 * The line at the bottom of the window. At one end, where the current pane is: its
 * branch, what it runs and how its last command went. At the other, what it is about,
 * Claude, and what goes on in the app, in groups. Each thing shows only while there is something to say, and
 * opens what it is about; a right click chooses which ones there are.
 *
 * @returns status bar
 */
export const StatusBar = () => {
	const texts = useAppTexts().status;
	const pane = useAtomValue(activePaneAtom);
	const look = useStatusLook();
	const isCompact = useCompactGit();
	const [hidden, setHidden] = useAtom(hiddenStatusAtom);
	const has = (item: StatusItem) => !hidden.includes(item);
	const folder = pane?.cwd ?? pane?.launch.command;

	/** Some things together; a group with nothing to say is not seen. */
	const groupOf = (items: Shown) => (
		<div className={styles.group} key={items[0][0]}>
			{items.map(([item, Item]) => has(item) && <Item key={item} />)}
		</div>
	);

	return (
		<footer
			className={styles.bar}
			data-status-bar
			onContextMenu={(event) =>
				showMenu(
					event,
					STATUS_ITEMS.map((item) => ({
						id: item,
						checked: has(item),
						icon: STATUS_ICONS[item],
						label: texts.items[item],
						onSelect: () =>
							setHidden(
								has(item)
									? [...hidden, item]
									: hidden.filter((other) => other !== item),
							),
					})),
					{ label: texts.itemsTitle },
				)
			}
		>
			<div className={styles.repo} data-compact={isCompact || undefined}>
				{has('branch') && <BranchButton />}
				{has('sync') && <SyncStatus />}
			</div>
			{look.folder && folder && (
				<span className={styles.command} title={folder}>
					{folder}
				</span>
			)}
			{groupOf(HERE)}
			<span className={styles.spacer} />
			{AT_END.map(groupOf)}
		</footer>
	);
};
