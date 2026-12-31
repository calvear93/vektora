import { Button, Tooltip } from '#libs/ui-core';
import { useAtomValue } from 'jotai';
import { Omnisearch } from '../../features/omnisearch/Omnisearch.tsx';
import { useAppActions } from '../../features/shortcuts/actions.hook.ts';
import { shortcutLabel } from '../../features/shortcuts/keybindings.ts';
import { canSplit } from '../../features/workspace/tabs.model.ts';
import { FilesButton } from '../../features/workspace/tabs/FilesButton.tsx';
import { NewTabButton } from '../../features/workspace/tabs/NewTabButton.tsx';
import { TabHistoryButton } from '../../features/workspace/tabs/TabHistoryButton.tsx';
import { TabStrip } from '../../features/workspace/tabs/TabStrip.tsx';
import {
	tabsLayoutAtom,
	workspaceAtom,
} from '../../features/workspace/workspace.store.ts';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { configOf, configInfoAtom } from '../../store/config.store.ts';
import { tabStripShownAtom } from '../layout.store.ts';
import { FlowsButton } from '../side-bar/FlowsButton.tsx';
import { BarButtons } from './BarButtons.tsx';
import { VisitButtons } from './VisitButtons.tsx';
import { WindowControls } from './WindowControls.tsx';
import styles from './TitleBar.module.css';

/**
 * The bar at the top of the window: its tabs (unless they are at the side), what
 * opens a new one, the search of everything, the buttons of the app and those
 * of the window. Its empty parts drag the window.
 *
 * @returns title bar
 */
export const TitleBar = () => {
	const texts = useAppTexts();
	const actions = useAppActions();
	const workspace = useAtomValue(workspaceAtom);
	// the rail holds the settings
	const isRail = useAtomValue(tabsLayoutAtom) === 'rail';
	const hasStrip = useAtomValue(tabStripShownAtom);
	const config = useAtomValue(configOf('keybindings', 'window'));
	const controls = config?.window.controls ?? 'auto';
	const platform = useAtomValue(configInfoAtom)?.platform;
	const quickKeys = shortcutLabel(
		config?.keybindings.quickOpen ?? config?.keybindings.palette,
	);
	// the buttons of the window sit where the system puts them: at the start on a Mac
	const side =
		controls === 'auto'
			? platform === 'macos'
				? 'start'
				: 'end'
			: controls;

	return (
		<header className={styles.bar} data-tauri-drag-region>
			<div className={styles.side}>
				{side === 'start' && <WindowControls variant='lights' />}

				{isRail && (
					<div className={styles.corner} data-tauri-drag-region />
				)}
				{hasStrip && (
					<>
						<div className={styles.actions}>
							<FilesButton />
							<TabHistoryButton />
						</div>
						<TabStrip />
						<div className={styles.actions}>
							<NewTabButton />
						</div>
					</>
				)}

				<div className={styles.spacer} data-tauri-drag-region />

				<div className={styles.actions}>
					<div className={styles.layout}>
						<VisitButtons />
					</div>
				</div>
			</div>

			<Omnisearch keys={quickKeys} />

			<div className={styles.side}>
				<div className={styles.spacer} data-tauri-drag-region />

				<div className={styles.actions}>
					<div className={styles.layout}>
						<Tooltip
							content={texts.titleBar.split}
							describes={false}
						>
							<Button
								disabled={!canSplit(workspace)}
								icon='columns'
								iconOnly
								onClick={() => actions.split()}
								size='sm'
								variant='ghost'
							>
								{texts.titleBar.split}
							</Button>
						</Tooltip>
						<BarButtons />
						{!isRail && <FlowsButton />}
					</div>
					{!isRail && (
						<Tooltip
							content={texts.titleBar.settings}
							describes={false}
						>
							<Button
								icon='settings'
								iconOnly
								onClick={() => actions.settings()}
								size='sm'
								variant='ghost'
							>
								{texts.titleBar.settings}
							</Button>
						</Tooltip>
					)}
				</div>

				{side !== 'start' && <WindowControls variant='buttons' />}
			</div>
		</header>
	);
};
