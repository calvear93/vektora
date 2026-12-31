import { Icon, Tooltip } from '#libs/ui-core';
import { useAtomValue, useSetAtom } from 'jotai';
import { type CSSProperties, useRef } from 'react';
import { attentionAtom } from '../../features/agents/attention/attention.store.ts';
import { gitViewAtom } from '../../features/git/git.store.ts';
import { useAppActions } from '../../features/shortcuts/actions.hook.ts';
import { useToolOrder } from '../../features/tool-order/tool-order.hook.ts';
import { useNewTabMenu } from '../../features/workspace/tabs/new-tab-menu.hook.tsx';
import { NewTabButton } from '../../features/workspace/tabs/NewTabButton.tsx';
import { TabHistoryButton } from '../../features/workspace/tabs/TabHistoryButton.tsx';
import { TabList } from '../../features/workspace/tabs/TabList.tsx';
import {
	renamingAtom,
	tabsLayoutAtom,
} from '../../features/workspace/workspace.store.ts';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { configOf } from '../../store/config.store.ts';
import { SIDES, type ViewId } from '../layout.model.ts';
import {
	shownInBarsAtom,
	sideBarsAtom,
	tabsColumnWidthAtom,
	toggleViewAtom,
} from '../layout.store.ts';
import { FlowsButton } from '../side-bar/FlowsButton.tsx';
import { ViewButton } from '../side-bar/ViewButton.tsx';
import { MENU_ICONS } from '../../features/menus/menu-icons.ts';
import { showMenu } from '../../features/menus/menu.model.ts';
import { RAIL_ICONS, useRailMenu } from './rail-menu.hook.ts';
import { useRailOpen } from './rail-open.hook.ts';
import { useViewsOpen } from './views-open.hook.ts';
import rail from '../../features/workspace/tabs/rail.module.css';

/**
 * The bar at the edge of the window: the tabs as icons, and under them the views of
 * the side bars. With the pointer on it, it opens over the content with their names, and
 * nothing beside it moves; told not to, it stays as it is and each tab shows its card.
 *
 * @returns icon rail
 */
const Rail = () => {
	const texts = useAppTexts();
	const actions = useAppActions();
	const bars = useAtomValue(sideBarsAtom);
	const shown = useAtomValue(shownInBarsAtom);
	const hasHover =
		useAtomValue(configOf('window'))?.window.railHover !== false;
	const width = useAtomValue(tabsColumnWidthAtom);
	const renaming = useAtomValue(renamingAtom);
	const wanted = Object.keys(useAtomValue(attentionAtom)).length;
	const changes = useAtomValue(gitViewAtom)?.status?.files.length ?? 0;
	const { handlers, isOpen: isShown } = useRailOpen(hasHover);
	// a name is written where it is read
	const isOpen = isShown || renaming !== null;
	const counts: Partial<Record<ViewId, number>> = {
		agents: wanted,
		git: changes,
	};
	const views = SIDES.flatMap((side) =>
		bars[side].views.map((view) => ({ side, view })),
	);
	// in the order the person dragged them to; the settings stay last, apart
	const { handle, ordered } = useToolOrder<'flows' | ViewId>(
		'rail',
		[...views.map(({ view }) => view), 'flows'],
		'y',
	);
	const { hidden, isAutoHidden, isCollapsed, menu, names, setRail } =
		useRailMenu();
	const foot = useRef<HTMLDivElement>(null);
	const {
		handlers: footHandlers,
		isOpen: isUnfolded,
		open: unfold,
	} = useViewsOpen(foot, isAutoHidden);
	const toggleView = useSetAtom(toggleViewAtom);
	const openNewMenu = useNewTabMenu();
	const offered = ordered.filter((id) => !hidden.includes(id));
	const hasShown = offered.some((id) => id !== 'flows' && shown.includes(id));
	// how many of what is put away wait for the person
	const waiting = offered.reduce(
		(sum, id) => sum + (counts[id as ViewId] ?? 0),
		0,
	);

	/** The count a view has on its own button, for its row in the menu of the folded ones. */
	const badgeOf = (id: 'flows' | ViewId) => {
		const count = counts[id as ViewId] ?? 0;

		return count > 0 ? (
			<span className={rail.count} data-in-menu data-view={id}>
				{count > 99 ? '99+' : count}
			</span>
		) : undefined;
	};

	const tools = (isCollapsed ? [] : offered).map((id) => {
		if (id === 'flows')
			return (
				<FlowsButton
					isNamed={isOpen || hasHover}
					isTool
					key={id}
					tool={handle(id)}
				/>
			);

		const side = views.find(({ view }) => view === id)?.side;

		return (
			side && (
				<ViewButton
					count={counts[id]}
					isCurrent={shown.includes(id)}
					isNamed={isOpen || hasHover}
					isTool
					key={id}
					menuOf={menu}
					side={side}
					tool={handle(id)}
					view={id}
				/>
			)
		);
	});

	return (
		<aside
			aria-label={texts.layout.rail}
			className={rail.box}
			data-open={isOpen || undefined}
			data-rail=''
			style={{ '--rail-wide': `${width}px` } as CSSProperties}
		>
			<div className={rail.rail} {...handlers}>
				<TabList layout='rail' />
				<div className={rail.new} onContextMenu={openNewMenu}>
					<button
						aria-label={texts.titleBar.newTab}
						title={isOpen || hasHover ? undefined : texts.titleBar.newTab}
						className={rail.tool}
						onClick={() => actions.newTab()}
						type='button'
					>
						<span className={rail.toolIcon}>
							<Icon name='plus' />
						</span>
						<span className={rail.toolName}>
							{texts.titleBar.newTab}
						</span>
					</button>
					<div className={rail.more} inert={!isOpen}>
						<NewTabButton isMenu />
						<TabHistoryButton />
					</div>
				</div>
				<div
					aria-label={texts.layout.tools}
					className={rail.tools}
					data-collapsed={isCollapsed || undefined}
					data-tool-bar=''
					ref={foot}
					{...footHandlers}
					onContextMenu={(event) => {
						// one of its buttons answered already, with its own
						if (!event.defaultPrevented)
							showMenu(event, menu(), {
								label: texts.layout.tools,
							});
					}}
					role='toolbar'
				>
					{isCollapsed && (
						<Tooltip
							content={texts.layout.rails.views}
							describes={false}
							disabled={isOpen || hasHover}
							side='right'
						>
							<button
								aria-haspopup='menu'
								aria-label={texts.layout.rails.views}
								className={rail.tool}
								data-rail-views=''
								onClick={(event) =>
									showMenu(
										event,
										[
											...offered.map((id) => ({
												id: `go:${id}`,
												checked:
													id !== 'flows' &&
													shown.includes(id),
												icon: RAIL_ICONS[id],
												label: names[id],
												// whose the count over the button is
												badge: badgeOf(id),
												onSelect: () =>
													id === 'flows'
														? actions.flows()
														: toggleView(id),
											})),
											{ type: 'separator' as const },
											{
												id: 'expand',
												icon: MENU_ICONS.expand,
												label: texts.layout.rails
													.expand,
												onSelect: () =>
													setRail({
														collapsed: false,
													}),
											},
										],
										{ label: texts.layout.rails.views },
									)
								}
								type='button'
							>
								<span className={rail.toolIcon}>
									<Icon name='blocks' />
									{waiting > 0 && (
										<span
											aria-hidden
											className={rail.count}
										>
											{waiting > 99 ? '99+' : waiting}
										</span>
									)}
								</span>
								<span className={rail.toolName}>
									{texts.layout.rails.views}
								</span>
							</button>
						</Tooltip>
					)}
					{isAutoHidden && offered.length > 0 ? (
						<>
							<button
								aria-expanded={isUnfolded}
								aria-label={texts.layout.rails.views}
								title={texts.layout.rails.views}
								className={rail.handle}
								onClick={unfold}
								type='button'
							>
								<Icon name='chevron-up' />
								{waiting > 0 && !isUnfolded && (
									<span aria-hidden className={rail.waiting}>
										{waiting > 99 ? '99+' : waiting}
									</span>
								)}
								{hasShown && !isUnfolded && (
									<span aria-hidden className={rail.shown} />
								)}
							</button>
							<div
								className={rail.views}
								data-unfolded={isUnfolded || undefined}
								inert={!isUnfolded}
							>
								{tools}
							</div>
						</>
					) : (
						tools
					)}
					<button
						aria-label={texts.titleBar.settings}
						title={isOpen || hasHover ? undefined : texts.titleBar.settings}
						className={rail.tool}
						data-fixed=''
						onClick={() => actions.settings()}
						type='button'
					>
						<span className={rail.toolIcon}>
							<Icon name='settings' />
						</span>
						<span className={rail.toolName}>
							{texts.titleBar.settings}
						</span>
					</button>
				</div>
			</div>
		</aside>
	);
};

/**
 * The rail of icons, while the settings put the tabs there.
 *
 * @returns icon rail; nothing with the tabs in another place
 */
export const IconRail = () =>
	useAtomValue(tabsLayoutAtom) === 'rail' ? <Rail /> : null;
