import { Button, Tooltip } from '#libs/ui-core';
import { useAtomValue, useSetAtom } from 'jotai';
import {
	type ComponentType,
	type CSSProperties,
	type ReactNode,
	useRef,
} from 'react';
import { onDemand } from '../../features/system/on-demand.tsx';
import { PaneBoundary } from '../../features/workspace/PaneBoundary.tsx';
import { TabPanes } from '../../features/workspace/TabPanes.tsx';
import { type Tab } from '../../features/workspace/tabs.model.ts';
import {
	tabsLayoutAtom,
	workspaceAtom,
} from '../../features/workspace/workspace.store.ts';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import {
	BAR_HEIGHT,
	BAR_WIDTH,
	type BarHalf,
	DEFAULT_BARS,
	isViewId,
	type Side,
	VIEW_IDS,
	type ViewId,
} from '../layout.model.ts';
import {
	enlargeBarAtom,
	moveViewAtom,
	resizeBarAtom,
	sideBarsAtom,
	toggleBarAtom,
} from '../layout.store.ts';
import { WidthHandle } from '../WidthHandle.tsx';
import { useBarDrag } from './bar-drag.hook.ts';
import { BarTab } from './BarTab.tsx';
import { VIEW_ICONS, ViewButton } from './ViewButton.tsx';
import styles from './SideBar.module.css';

const VIEWS: Record<ViewId, ComponentType> = {
	agents: onDemand(
		async () =>
			(await import('../../features/agents/AgentsPanel.tsx')).AgentsPanel,
	),
	data: onDemand(
		async () =>
			(await import('../../features/data/DataPanel.tsx')).DataPanel,
	),
	files: onDemand(
		async () =>
			(await import('../../features/files/FilesPanel.tsx')).FilesPanel,
	),
	git: onDemand(
		async () => (await import('../../features/git/GitPanel.tsx')).GitPanel,
	),
	http: onDemand(
		async () =>
			(await import('../../features/http/HttpPanel.tsx')).HttpPanel,
	),
};

/** The way each bar grows as its inner edge is dragged. */
const GROWS = { bottom: 'up', left: 'right', right: 'left' } as const;

/** Props of a half of a bar. */
interface HalfProps {
	half: BarHalf;
	/** Whether the names of what it has are over it. */
	hasStrip: boolean;
	side: Side;
	/** The buttons of the bar, at the end of the names. */
	tools?: ReactNode;
}

/** What a half of a bar has: the names of it, and the one on show. */
const Half = ({ half: { items, shown }, hasStrip, side, tools }: HalfProps) => {
	const texts = useAppTexts().layout;
	const { tabs } = useAtomValue(workspaceAtom);
	const drag = useBarDrag();
	const tabOf = (item: string): Tab | undefined =>
		tabs.find(({ id }) => id === item);
	const tab = tabOf(shown);
	const View = isViewId(shown) ? VIEWS[shown] : undefined;

	return (
		<section
			aria-label={isViewId(shown) ? texts.views[shown] : texts.bar[side]}
			className={styles.half}
			data-bar-half=''
			data-place={isViewId(shown) ? shown : undefined}
			data-view={isViewId(shown) ? shown : undefined}
		>
			{hasStrip && (
				<div className={styles.head}>
					<div
						aria-label={texts.viewsOf(texts.bar[side])}
						className={styles.views}
						data-bar-strip=''
						role='toolbar'
					>
						{items.map((item) => {
							const one = tabOf(item);

							if (one)
								return (
									<BarTab
										isShown={item === shown}
										key={item}
										tab={one}
									/>
								);

							return isViewId(item) ? (
								<ViewButton
									isCurrent={item === shown}
									isNamed={side === 'bottom'}
									key={item}
									side={side}
									view={item}
								/>
							) : null;
						})}
					</div>
					{tools}
				</div>
			)}
			<div
				className={styles.view}
				// a view is taken by its title too, as a window is
				onPointerDown={(event) => {
					const pressed = event.target as Element;
					const head = pressed.closest<HTMLElement>('header');

					if (
						isViewId(shown) &&
						head &&
						head === event.currentTarget.querySelector('header') &&
						!pressed.closest(
							'a, button, input, textarea, [role="menu"], [popover]',
						)
					)
						drag(event, head, {
							label: texts.views[shown],
							view: shown,
						});
				}}
			>
				{View && (
					<PaneBoundary key={shown}>
						<View />
					</PaneBoundary>
				)}
				{tab && <TabPanes place={side} tab={tab} />}
			</div>
		</section>
	);
};

/** What a bar with nothing in it says: what can go there, and how. */
const Invitation = ({ side }: { side: Side }) => {
	const texts = useAppTexts().layout;
	const moveView = useSetAtom(moveViewAtom);

	return (
		<div className={styles.invitation}>
			<p className={styles.inviteTitle}>{texts.emptyTitle}</p>
			<p className={styles.inviteText}>{texts.emptyHint}</p>
			<div className={styles.inviteViews}>
				{VIEW_IDS.map((view: ViewId) => (
					<Button
						icon={VIEW_ICONS[view]}
						key={view}
						onClick={() => void moveView({ side, view })}
						size='sm'
						variant='outlined'
					>
						{texts.views[view]}
					</Button>
				))}
			</div>
		</div>
	);
};

/** Props of a bar. */
export interface SideBarProps {
	side: Side;
}

/**
 * A bar around what is worked on: the views that live there and the tabs taken to it,
 * one at a time or two at once, with what chooses among them. Its inner edge drags its
 * size.
 *
 * @param props - side bar props
 *
 * @returns side bar
 */
export const SideBar = ({ side }: SideBarProps) => {
	const texts = useAppTexts().layout;
	const { halves, isLarge, isOpen, width } = useAtomValue(sideBarsAtom)[side];
	const resizeBar = useSetAtom(resizeBarAtom);
	const enlargeBar = useSetAtom(enlargeBarAtom);
	const toggleBar = useSetAtom(toggleBarAtom);
	// the rail of icons holds what chooses among the views
	const isRail = useAtomValue(tabsLayoutAtom) === 'rail';
	const bar = useRef<HTMLElement>(null);
	const items = halves.flatMap((half) => half.items);
	const isBottom = side === 'bottom';
	const range = isBottom ? BAR_HEIGHT : BAR_WIDTH;
	const hasStrip = (half: BarHalf) =>
		isBottom ||
		halves.length > 1 ||
		half.items.some((item) => !isViewId(item)) ||
		(!isRail && half.items.length > 1);
	const tools = isBottom && (
		<div className={styles.tools}>
			<Tooltip
				content={isLarge ? texts.shrink : texts.enlarge}
				describes={false}
			>
				<Button
					aria-pressed={isLarge}
					icon={isLarge ? 'minimize' : 'maximize'}
					iconOnly
					onClick={() => enlargeBar(side)}
					size='sm'
					variant='ghost'
				>
					{isLarge ? texts.shrink : texts.enlarge}
				</Button>
			</Tooltip>
			<Tooltip content={texts.closeBar} describes={false}>
				<Button
					icon='close'
					iconOnly
					onClick={() => toggleBar(side)}
					size='sm'
					variant='ghost'
				>
					{texts.closeBar}
				</Button>
			</Tooltip>
		</div>
	);

	return (
		<aside
			aria-label={texts.bar[side]}
			className={styles.bar}
			data-bar={side}
			data-items={items.join(' ')}
			data-large={isLarge || undefined}
			data-open={isOpen || undefined}
			data-side={side}
			inert={!isOpen}
			ref={bar}
			style={{ '--bar-width': `${width}px` } as CSSProperties}
		>
			<div className={styles.inner} data-halves={halves.length}>
				{halves.map((half, index) => (
					<Half
						half={half}
						hasStrip={hasStrip(half)}
						key={index === 0 ? 'first' : 'second'}
						side={side}
						tools={index === halves.length - 1 && tools}
					/>
				))}
				{halves.length === 0 && isOpen && <Invitation side={side} />}
			</div>
			<WidthHandle
				bar={bar}
				grows={GROWS[side]}
				label={texts.resize(texts.bar[side], isBottom)}
				max={range.max}
				min={range.min}
				onReset={() =>
					resizeBar({ side, width: DEFAULT_BARS[side].width })
				}
				onResize={(next) => resizeBar({ side, width: next })}
				value={width}
			/>
		</aside>
	);
};
