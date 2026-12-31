import { Button } from '#libs/ui-core';
import { useAtomValue, useSetAtom } from 'jotai';
import { attentionAtom } from '../../features/agents/attention/attention.store.ts';
import { MENU_ICONS } from '../../features/menus/menu-icons.ts';
import { showMenu } from '../../features/menus/menu.model.ts';
import { LookMark } from '../../features/look/LookMark.tsx';
import { PaneIcon } from '../../features/workspace/PaneIcon.tsx';
import {
	namingPane,
	type Tab,
	tabTitle,
} from '../../features/workspace/tabs.model.ts';
import { closeTabAtom } from '../../features/workspace/workspace.store.ts';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { showItemAtom } from '../layout.store.ts';
import { useBarDrag } from './bar-drag.hook.ts';
import { useMoveMenu } from './move-menu.hook.ts';
import styles from './SideBar.module.css';

/** Props of a tab in a bar. */
export interface BarTabProps {
	/** Whether its half shows it. */
	isShown: boolean;
	tab: Tab;
}

/**
 * The name of a tab that was taken to a bar: it shows it there, and is dragged to
 * another place, or closed.
 *
 * @param props - the tab, and whether it is on show
 *
 * @returns the name, with what closes it
 */
export const BarTab = ({ isShown, tab }: BarTabProps) => {
	const texts = useAppTexts();
	const show = useSetAtom(showItemAtom);
	const close = useSetAtom(closeTabAtom);
	const wanted = useAtomValue(attentionAtom)[tab.id];
	const drag = useBarDrag();
	const moveMenu = useMoveMenu();
	const title = tabTitle(tab);

	return (
		<div
			className={styles.item}
			data-attention={wanted}
			data-bar-item={tab.id}
			data-shown={isShown || undefined}
			onAuxClick={(event) => {
				if (event.button === 1) close(tab.id);
			}}
			onPointerDown={(event) => {
				if ((event.target as Element).closest('[data-close]')) return;

				drag(event, event.currentTarget, { tab });
			}}
		>
			<button
				aria-pressed={isShown}
				className={styles.itemName}
				onClick={() => show(tab.id)}
				onContextMenu={(event) =>
					showMenu(
						event,
						[
							...moveMenu(tab.id, tab.dock, true),
							{ type: 'separator' },
							{
								id: 'close',
								icon: MENU_ICONS.close,
								label: texts.tabs.close,
								onSelect: () => close(tab.id),
							},
						],
						{ label: title },
					)
				}
				title={title}
				type='button'
			>
				{tab.icon ? (
					<LookMark icon={tab.icon} />
				) : (
					<PaneIcon pane={namingPane(tab)} />
				)}
				<span className={styles.itemText}>{title}</span>
			</button>
			<Button
				className={styles.itemClose}
				data-close=''
				icon='close'
				iconOnly
				onClick={() => close(tab.id)}
				size='sm'
				variant='ghost'
			>
				{`${texts.tabs.close}: ${title}`}
			</Button>
		</div>
	);
};
