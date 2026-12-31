import { isApplePlatform, useGlassBacking } from '#libs/ui-core';
import { useAtomValue, useSetAtom } from 'jotai';
import { useEffect, useEffectEvent, useMemo, useRef } from 'react';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import { configOf } from '../../../store/config.store.ts';
import { getSession } from '../../terminal/terminal.registry.ts';
import { type PaneLayout } from '../pane-layout.model.ts';
import { PaneIcon } from '../PaneIcon.tsx';
import { useTabAgentLook } from '../../agents/agent-look.hook.ts';
import { colorOfFigure } from '../../agents/avatar/AgentAvatar.tsx';
import {
	folderName,
	layoutOf,
	namingPane,
	type Pane,
	type Tab,
	type TabColor,
	tabTitle,
} from '../tabs.model.ts';
import { colorProps } from '../tabs/tab-color.model.ts';
import { SignBadge } from '../tabs/SignBadge.tsx';
import { useTabSign } from '../tabs/tab-sign.hook.ts';
import { TabMark } from '../tabs/TabMark.tsx';
import { workspaceAtom } from '../workspace.store.ts';
import { heldOf } from './recent.model.ts';
import {
	endSwitchAtom,
	pointSwitchAtom,
	switchingAtom,
	switchTabAtom,
} from './switcher.store.ts';
import {
	readSwitcher,
	stepOf,
	type SwitcherLook,
} from './switcher-look.model.ts';
import { useTabDoing } from './tab-doing.hook.ts';
import styles from './TabSwitcher.module.css';

/** The lines of a terminal a preview has room for. */
const LINES = 20;

/** The last lines a terminal shows, the empty ones at its end left out. */
const lastLines = (paneId: string) => {
	const rows = getSession(paneId)?.screen().rows ?? [];
	const end = rows.findLastIndex(({ text }) => text.trim() !== '');

	return rows
		.slice(Math.max(end + 1 - LINES, 0), end + 1)
		.map(({ text }) => text);
};

interface PartProps {
	layout: PaneLayout;
	panes: readonly Pane[];
	tabIcon: Tab['icon'];
}

/** The panes of a tab in small, sharing its space as they do. */
const Part = ({ layout, panes, tabIcon: icon }: PartProps) => {
	if (typeof layout !== 'string')
		return (
			<span className={styles.split} data-direction={layout.direction}>
				<Part layout={layout.first} panes={panes} tabIcon={icon} />
				<Part layout={layout.second} panes={panes} tabIcon={icon} />
			</span>
		);

	const pane = panes.find(({ id }) => id === layout);

	if (!pane) return null;

	const isTerminal = pane.kind === 'terminal' || pane.kind === 'agent';
	const lines = isTerminal ? lastLines(pane.id) : [];

	return (
		<span className={styles.pane} data-kind={pane.kind}>
			{lines.length > 0 ? (
				<span aria-hidden className={styles.lines}>
					{lines.join('\n')}
				</span>
			) : (
				<span aria-hidden className={styles.paneMark}>
					<PaneIcon pane={pane} tabIcon={icon} />
				</span>
			)}
		</span>
	);
};

/** The colour a tab is told by: its own, the one of its group, or the one of its avatar. */
const useColorOf = (tab: Tab) => {
	const { groups } = useAtomValue(workspaceAtom);
	const figure = useTabAgentLook(tab)?.figure;

	return colorProps(
		tab.color ??
			groups.find(({ id }) => id === tab.groupId)?.color ??
			(figure && (colorOfFigure(figure) as TabColor)),
	);
};

const folderOf = (tab: Tab) => {
	const { cwd, document, launch } = namingPane(tab);

	return folderName(cwd ?? launch.cwd ?? '') || document?.path || '';
};

interface CardProps {
	isChosen: boolean;
	look: SwitcherLook;
	onChoose: () => void;
	onPoint: () => void;
	tab: Tab;
}

/** A tab in the switcher: its icon or its avatar, its name and what it is at. */
const Card = ({ isChosen, look, onChoose, onPoint, tab }: CardProps) => {
	const card = useRef<HTMLButtonElement>(null);
	const title = tabTitle(tab);
	const sign = useTabSign(tab);
	const doing = useTabDoing(tab);
	const folder = folderOf(tab);
	const group = useAtomValue(workspaceAtom).groups.find(
		({ id }) => id === tab.groupId,
	);

	useEffect(() => {
		if (isChosen) card.current?.scrollIntoView({ block: 'nearest' });
	}, [isChosen]);

	return (
		<button
			{...useColorOf(tab)}
			aria-label={title}
			aria-selected={isChosen}
			className={styles.card}
			data-chosen={isChosen || undefined}
			data-switch-tab={tab.id}
			onClick={onChoose}
			onPointerMove={onPoint}
			ref={card}
			role='option'
			tabIndex={-1}
			type='button'
		>
			<span className={styles.mark}>
				<TabMark size={32} tab={tab} />
				{sign && <SignBadge sign={sign} />}
			</span>
			{look.style !== 'icons' && (
				<span className={styles.text}>
					<span className={styles.title}>{title}</span>
					{look.doing && (
						<span className={styles.doing} data-sign={sign}>
							{doing}
						</span>
					)}
					{look.folder && look.style === 'tiles' && (
						<span className={styles.folder}>{folder}</span>
					)}
				</span>
			)}
			{look.folder && look.style === 'list' && (
				<span className={styles.place}>
					{group && (
						<span className={styles.group}>{group.name}</span>
					)}
					<span className={styles.folder}>{folder}</span>
				</span>
			)}
		</button>
	);
};

/** The name of the tab chosen, large, under a row that has only icons. */
const Chosen = ({ look, tab }: { look: SwitcherLook; tab: Tab }) => {
	const said = [useTabDoing(tab), folderOf(tab)].filter(
		(text, index) => text && (index === 0 ? look.doing : look.folder),
	);

	return (
		<p className={styles.chosen}>
			<strong>{tabTitle(tab)}</strong>
			<span>{said.join(' · ')}</span>
		</p>
	);
};

/** What the tab chosen has on it, in small, beside the list. */
const Preview = ({ look, tab }: { look: SwitcherLook; tab: Tab }) => {
	// read once for each tab: a terminal is not read at every key
	const layout = useMemo(() => layoutOf(tab), [tab]);

	return (
		<div {...useColorOf(tab)} className={styles.preview}>
			<p className={styles.previewHead}>
				<strong>{tabTitle(tab)}</strong>
				{look.folder && <span>{folderOf(tab)}</span>}
			</p>
			<span className={styles.space}>
				<Part layout={layout} panes={tab.panes} tabIcon={tab.icon} />
			</span>
		</div>
	);
};

/**
 * The switcher of tabs, as the one of the windows of a system: while the keys of its
 * shortcut are held it shows the tabs, the last used first, and each press goes on to
 * the next; letting go goes to the one chosen. A short press is the tab used before.
 *
 * @returns tab switcher
 */
export const TabSwitcher = () => {
	const texts = useAppTexts().interface;
	const open = useAtomValue(switchingAtom);
	const tabs = useAtomValue(workspaceAtom).tabs;
	const keys =
		useAtomValue(configOf('keybindings'))?.keybindings.switchTab ?? '';
	const step = useSetAtom(switchTabAtom);
	const point = useSetAtom(pointSwitchAtom);
	const end = useSetAtom(endSwitchAtom);
	const look = readSwitcher(
		useAtomValue(configOf('window'))?.window.switcher,
	);
	const box = useRef<HTMLDivElement>(null);

	useGlassBacking(box);
	const cards = useRef<HTMLDivElement>(null);
	const isOpen = open !== null;

	const hear = useEffectEvent((event: KeyboardEvent) => {
		const held = heldOf(keys, isApplePlatform());
		const isHeld = held.some(
			(name) => event[`${name as 'alt' | 'ctrl' | 'meta' | 'shift'}Key`],
		);

		if (event.type === 'keyup') {
			if (!isHeld) end();

			return;
		}

		const move = stepOf(
			event.key,
			[...(cards.current?.children ?? [])].map(
				(card) => (card as HTMLElement).offsetTop,
			),
		);

		if (event.key !== 'Escape' && event.key !== 'Enter' && !move) return;

		// while it is open these keys are its own: not of the terminal under it
		event.preventDefault();
		event.stopPropagation();

		if (move) step(move);
		else end(event.key === 'Escape');
	});
	const leave = useEffectEvent(() => end(true));
	// a shortcut with nothing to hold has nothing to let go of: it goes right away
	const settle = useEffectEvent(() => {
		if (heldOf(keys, isApplePlatform()).length === 0) end();
	});

	useEffect(() => {
		if (!isOpen) return undefined;

		// over everything, the dialogs too; where the browser has no such layer it is
		// still a box fixed over the page
		box.current?.showPopover?.();
		settle();
		globalThis.addEventListener('keyup', hear, true);
		globalThis.addEventListener('keydown', hear, true);
		globalThis.addEventListener('blur', leave);

		return () => {
			globalThis.removeEventListener('keyup', hear, true);
			globalThis.removeEventListener('keydown', hear, true);
			globalThis.removeEventListener('blur', leave);
		};
	}, [isOpen]);

	if (!open) return null;

	const chosen = tabs.find(({ id }) => id === open.ids[open.index]);

	return (
		<div
			aria-label={texts.switcher}
			className={styles.switcher}
			data-icon-size={look.icon}
			data-look={look.style}
			data-tab-switcher
			popover='manual'
			ref={box}
			role='listbox'
		>
			<div className={styles.body}>
				<div className={styles.cards} ref={cards}>
					{open.ids.map((id, index) => {
						const tab = tabs.find((one) => one.id === id);

						return (
							tab && (
								<Card
									isChosen={index === open.index}
									key={id}
									look={look}
									onChoose={() => {
										point(index);
										end();
									}}
									onPoint={() => {
										if (index !== open.index) point(index);
									}}
									tab={tab}
								/>
							)
						);
					})}
				</div>
				{chosen && look.style === 'icons' && (
					<Chosen look={look} tab={chosen} />
				)}
				{chosen && look.style === 'preview' && (
					<Preview look={look} tab={chosen} />
				)}
			</div>
			<p className={styles.hint}>{texts.switcherHint}</p>
		</div>
	);
};
