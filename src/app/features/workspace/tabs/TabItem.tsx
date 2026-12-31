import { HoverCard, Icon } from '#libs/ui-core';
import { useAtom, useAtomValue, useSetAtom } from 'jotai';
import { type PointerEvent, useEffect, useRef, useState } from 'react';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import { type TabsLayout } from '../../../layout/layout.model.ts';
import { configOf } from '../../../store/config.store.ts';
import {
	useTabAgentLook,
	useTabHarnessIcon,
} from '../../agents/agent-look.hook.ts';
import { attentionAtom } from '../../agents/attention/attention.store.ts';
import { SLIDES } from '../../drag/slide.hook.ts';
import { lettersOf } from '../../look/letters.model.ts';
import { showMenu } from '../../menus/menu.model.ts';
import { giveKeyboard } from '../../terminal/terminal-focus.ts';
import {
	folderName,
	isPlainTerminal,
	namingPane,
	type Tab,
	type TabColor,
	tabTitle,
} from '../tabs.model.ts';
import {
	closeTabAtom,
	editingGroupAtom,
	focusTabAtom,
	foldTabAtom,
	renamingAtom,
	dressTabAtom,
} from '../workspace.store.ts';
import { tabMonogramsAtom } from './monogram.store.ts';
import { RenameInput } from './RenameInput.tsx';
import { SignBadge } from './SignBadge.tsx';
import { colorProps } from './tab-color.model.ts';
import { INCOMING, tabDragAtom } from './tab-drag.store.ts';
import { useTabMenus } from './tab-menu.hook.tsx';
import { useTabSign } from './tab-sign.hook.ts';
import { TabCard } from './TabCard.tsx';
import { AccountMark } from '../../claude/accounts/AccountMark.tsx';
import { TabMark } from './TabMark.tsx';
import rail from './rail.module.css';
import styles from './tabs.module.css';

export interface TabItemProps {
	/** How many files are under it. */
	files: number;
	isActive: boolean;
	/** Along the title bar, down a column, or in the rail of icons. */
	layout: TabsLayout;
	tab: Tab;
	/** The colour of its group, which it takes when it has none of its own. */
	groupColor?: TabColor;
}

/**
 * A tab, in the title bar or in the rail: its icon (the avatar of its agent, when it
 * runs one), its name, and at the side the folder it is in. A double click or F2
 * renames it in place; a right click opens its menu.
 *
 * @param props - tab item props
 *
 * @returns tab item
 */
export const TabItem = ({
	files,
	groupColor,
	isActive,
	layout,
	tab,
}: TabItemProps) => {
	const texts = useAppTexts();
	const isRail = layout === 'rail';
	const s = isRail ? rail : styles;
	const tabRef = useRef<HTMLDivElement>(null);
	const menus = useTabMenus();
	const focusTab = useSetAtom(focusTabAtom);
	const closeTab = useSetAtom(closeTabAtom);
	const dressTab = useSetAtom(dressTabAtom);
	const foldTab = useSetAtom(foldTabAtom);
	const [renaming, setRenaming] = useAtom(renamingAtom);
	const pane = namingPane(tab);
	const look = useTabAgentLook(tab);
	const harnessIcon = useTabHarnessIcon(tab);
	const wanted = useAtomValue(attentionAtom)[tab.id];
	const sign = useTabSign(tab);
	const bars = useAtomValue(configOf('window'))?.window;
	// an icon the person gave to the tab always shows, and so does the one of a file
	const hasIcon =
		(look ?? harnessIcon)
			? !pane.agent || bars?.agentTabIcon !== false
			: bars?.terminalTabIcon === true || !isPlainTerminal(tab);
	const dragged = useAtomValue(tabDragAtom);
	const isGroupEdited = useAtomValue(editingGroupAtom) !== null;
	const [isClosing, setClosing] = useState(false);
	const isLifted = dragged?.id === tab.id;

	// the one that is gone to may be past the end of the ones on show, and so may the
	// one on show once the window is made smaller. Not each time its bar changes size:
	// the rail does as the pointer comes to it, and would leave where the person scrolled
	useEffect(() => {
		if (!isActive) return;

		const reveal = () =>
			tabRef.current?.scrollIntoView({
				block: 'nearest',
				inline: 'nearest',
			});

		reveal();
		globalThis.addEventListener('resize', reveal);

		return () => globalThis.removeEventListener('resize', reveal);
	}, [isActive]);

	const title = tabTitle(tab);
	const isDirty = tab.panes.some((pane) => pane.isDirty);
	const isPreview = tab.panes.some((pane) => pane.document?.isPreview);
	const folder = pane.cwd ?? pane.launch.cwd;
	const openMenu = (at: Parameters<typeof showMenu>[0]) =>
		showMenu(at, menus.tabMenu(tab), {
			label: texts.tabs.menu(title),
		});

	const go = () => {
		focusTab(tab.id);
		// the current one too: a press on it goes on to its terminal
		giveKeyboard(tab.activePaneId);
	};

	/** The middle button closes on letting go: until then the tab says it will. */
	const pressMiddle = (event: PointerEvent) => {
		if (event.button !== 1) return;

		const listening = new AbortController();
		const options = { signal: listening.signal };
		const end = () => {
			listening.abort();
			setClosing(false);
		};

		setClosing(true);
		globalThis.addEventListener('pointerup', end, options);
		globalThis.addEventListener('pointercancel', end, options);
		globalThis.addEventListener('blur', end, options);
	};

	const star = tab.isStarred && (
		<span aria-label={texts.tabs.isStarred} className={s.star} role='img'>
			<Icon name='star' />
		</span>
	);
	const account = tab.panes.find(({ launch }) => launch.accountId)?.launch
		.accountId;
	const own = lettersOf(tab.icon);
	const monograms = useAtomValue(tabMonogramsAtom);
	const letters = bars?.terminalTabIcon
		? undefined
		: monograms.get(tab.id)?.letters;
	const mark =
		isRail && !look && !harnessIcon && (own || letters) ? (
			<span
				aria-hidden
				className={rail.letters}
				data-letters={(own ?? letters)?.length}
				data-monogram
			>
				{own ?? letters}
			</span>
		) : (
			<TabMark
				className={styles.tabIcon}
				size={isRail ? 32 : 20}
				tab={tab}
			/>
		);

	return (
		<div
			className={s.tab}
			data-active={isActive || undefined}
			// back at work, that it was done is not news any more
			data-attention={sign === 'working' ? undefined : wanted}
			{...colorProps(tab.color ?? groupColor)}
			data-closing={isClosing || undefined}
			// with a colour of its own, the one of its group does not show through
			data-color-own={(tab.color && groupColor) || undefined}
			data-ended={pane.exitCode !== undefined || undefined}
			data-incoming={tab.id === INCOMING || undefined}
			data-layout={layout}
			data-leaving={(isLifted && dragged.isLeaving) || undefined}
			data-lifted={isLifted || undefined}
			// a file, under the tab it was opened from
			data-nested={tab.parentId ? '' : undefined}
			data-no-icon={!hasIcon || undefined}
			data-nudge={bars?.tabNudge !== false || undefined}
			data-sign={sign}
			data-tab-id={tab.id}
			ref={tabRef}
			{...{ [SLIDES]: tab.id }}
			onContextMenu={openMenu}
			onPointerDown={pressMiddle}
		>
			{renaming === tab.id ? (
				<RenameInput
					label={texts.tabs.nameOf(title)}
					onCancel={() => setRenaming(null)}
					onCommit={(name) => {
						// left as it was, it goes on following its folder or its program
						if (name.trim() !== title)
							void dressTab({ tabId: tab.id, look: { name } });
						setRenaming(null);
					}}
					value={title}
				/>
			) : (
				<HoverCard
					// beside the whole tab: its buttons are after its name
					anchor={tabRef}
					className={s.tabHover}
					// let go over it, the pointer rests there: what names the group is under
					disabled={isGroupEdited}
					content={
						<TabCard
							isActive={isActive}
							onClose={() => closeTab(tab.id)}
							onGo={go}
							tab={tab}
							wanted={wanted}
						/>
					}
					// with the rail that does not open, the card is what tells it from
					// the others
					openDelay={isRail && bars?.railHover === false ? 220 : 700}
					side={layout === 'top' ? 'bottom' : 'right'}
				>
					<button
						aria-selected={isActive}
						className={s.tabButton}
						onAuxClick={(event) => {
							// the middle button closes a tab, as in a browser
							if (event.button === 1) closeTab(tab.id);
						}}
						onClick={go}
						onDoubleClick={() => setRenaming(tab.id)}
						onKeyDown={(event) => {
							if (event.key === 'F2') setRenaming(tab.id);
							if (
								event.key === 'ContextMenu' ||
								(event.shiftKey && event.key === 'F10')
							) {
								event.preventDefault();
								openMenu(event.currentTarget);
							}
						}}
						role='tab'
						type='button'
					>
						{isRail ? (
							<span className={rail.tile}>
								{mark}
								{isClosing && (
									<span aria-hidden className={rail.closing}>
										<Icon name='close' />
									</span>
								)}
								{sign && <SignBadge sign={sign} />}
								{star}
								{account && (
									<span className={rail.account}>
										<AccountMark id={account} />
									</span>
								)}
							</span>
						) : (
							<span className={styles.mark}>
								{mark}
								{sign && <SignBadge sign={sign} />}
							</span>
						)}
						{!isRail && star}
						{!isRail && <AccountMark id={account} />}
						{isDirty && (
							<span
								aria-label={texts.viewers.unsaved}
								className={s.dirty}
								role='img'
							/>
						)}
						<span className={s.tabText}>
							<span
								className={s.tabTitle}
								data-preview={isPreview || undefined}
							>
								{title}
							</span>
							{layout !== 'top' && folder && !tab.parentId && (
								<span className={s.tabPath}>
									{folderName(folder)}
								</span>
							)}
						</span>
					</button>
				</HoverCard>
			)}
			{files > 0 && (
				<button
					aria-expanded={!tab.isFolded}
					aria-label={texts.tabs.filesOf(title, files)}
					className={s.tabFold}
					onClick={() => foldTab(tab.id)}
					title={
						tab.isFolded
							? texts.tabs.showFiles
							: texts.tabs.foldFiles
					}
					type='button'
				>
					{files}
					<Icon name='chevron-down' />
				</button>
			)}
			<button
				aria-label={texts.titleBar.closeTab(title)}
				title={texts.titleBar.closeTab(title)}
				className={s.tabClose}
				onClick={() => closeTab(tab.id)}
				type='button'
			>
				<Icon name='close' />
			</button>
		</div>
	);
};
