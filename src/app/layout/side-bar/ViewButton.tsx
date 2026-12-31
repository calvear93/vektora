import { Icon, type IconName, Tooltip } from '#libs/ui-core';
import { useSetAtom } from 'jotai';
import { type MenuItem, showMenu } from '../../features/menus/menu.model.ts';
import { type ToolHandle } from '../../features/tool-order/tool-order.hook.ts';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { type Side, type ViewId } from '../layout.model.ts';
import { showItemAtom, toggleViewAtom } from '../layout.store.ts';
import { useBarDrag } from './bar-drag.hook.ts';
import { useMoveMenu } from './move-menu.hook.ts';
import rail from '../../features/workspace/tabs/rail.module.css';
import styles from './SideBar.module.css';

/** The icon of each view. */
export const VIEW_ICONS: Record<ViewId, IconName> = {
	agents: 'bot',
	data: 'database',
	files: 'folder',
	git: 'git-branch',
	http: 'send',
};

export interface ViewButtonProps {
	/** Whether its bar is open on it. */
	isCurrent: boolean;
	side: Side;
	view: ViewId;
	/** How many things of the view are waiting to be seen, over its icon. */
	count?: number;
	/** Whether its name is in sight, so no hint has to say it. */
	isNamed?: boolean;
	/** In the rail of icons: with its name, which shows once the rail opens. */
	isTool?: boolean;
	/** What lets the person take it to another place among the tools of the rail. */
	tool?: ToolHandle;
	/** The menu it shows instead of its own, which only moves it to another bar. */
	menuOf?: (view: ViewId, side: Side) => MenuItem[];
}

/**
 * What chooses a view of a bar; in the rail of icons, it closes the bar too.
 * Dragged, or through its menu, it takes the view to another bar.
 *
 * @param props - view button props
 *
 * @returns view button
 */
export const ViewButton = ({
	count = 0,
	isCurrent,
	isNamed = false,
	isTool = false,
	menuOf,
	side,
	tool,
	view,
}: ViewButtonProps) => {
	const texts = useAppTexts().layout;
	const showItem = useSetAtom(showItemAtom);
	const toggleView = useSetAtom(toggleViewAtom);
	const name =
		count > 0 ? texts.waiting(texts.views[view], count) : texts.views[view];
	const drag = useBarDrag();
	const moveMenu = useMoveMenu();

	return (
		<Tooltip
			content={name}
			describes={false}
			disabled={isNamed}
			side={isTool ? 'right' : 'bottom'}
		>
			<button
				aria-label={name}
				aria-pressed={isCurrent}
				className={isTool ? rail.tool : styles.viewButton}
				data-bar-item={isTool ? undefined : view}
				data-place={view}
				data-tool={tool?.['data-tool']}
				data-tool-dragged={tool?.['data-tool-dragged']}
				onClick={() => (isTool ? toggleView(view) : showItem(view))}
				onContextMenu={(event) =>
					showMenu(
						event,
						menuOf?.(view, side) ?? moveMenu(view, side),
						{
							label: texts.views[view],
						},
					)
				}
				onKeyDown={tool?.onKeyDown}
				onPointerDown={(event) => {
					// along the rail it changes its place; out of it, its bar
					tool?.onPointerDown(event);
					drag(event, event.currentTarget, {
						label: texts.views[view],
						view,
					});
				}}
				type='button'
			>
				{isTool ? (
					<>
						<span className={rail.toolIcon}>
							<Icon name={VIEW_ICONS[view]} />
							{count > 0 && (
								<span
									aria-hidden
									className={rail.count}
									data-view={view}
								>
									{count > 99 ? '99+' : count}
								</span>
							)}
						</span>
						<span className={rail.toolName}>
							{texts.views[view]}
						</span>
					</>
				) : (
					<>
						<Icon name={VIEW_ICONS[view]} size='sm' />
						{isNamed && <span>{texts.views[view]}</span>}
					</>
				)}
			</button>
		</Tooltip>
	);
};
