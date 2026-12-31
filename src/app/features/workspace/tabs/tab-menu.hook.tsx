import { AnyIcon, type IconName, toast, useDialogs } from '#libs/ui-core';
import { useAtomValue, useSetAtom, useStore } from 'jotai';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import { useMoveMenu } from '../../../layout/side-bar/move-menu.hook.ts';
import { configOf } from '../../../store/config.store.ts';
import {
	activeProviderAtom,
	claudePanesAtom,
	harnessesAtom,
	openClaudeAtom,
} from '../../agents/agents.store.ts';
import { AgentAvatar } from '../../agents/avatar/AgentAvatar.tsx';
import { isFigure } from '../../agents/avatar/avatar.model.ts';
import { saveAsProfileAtom } from '../../settings/profile-save.store.ts';
import { shortcutLabel } from '../../shortcuts/keybindings.ts';
import {
	moveTabToWindowAtom,
	otherWindowsAtom,
} from '../tab-transfer.store.ts';
import {
	folderName,
	namingPane,
	stripTabs,
	type Tab,
	TAB_COLORS,
	type TabColor,
	type TabGroup,
	tabTitle,
} from '../tabs.model.ts';
import {
	closeFilesAtom,
	freeTabAtom,
	assignTabAtom,
	closeGroupAtom,
	closeOtherTabsAtom,
	closeTabAtom,
	duplicateTabAtom,
	focusTabAtom,
	groupTabAtom,
	keepFolderLookAtom,
	mixGroupColorsAtom,
	renamingAtom,
	shiftTabAtom,
	starTabAtom,
	dressTabAtom,
	tabsLayoutAtom,
	ungroupAtom,
	updateGroupAtom,
	workspaceAtom,
} from '../workspace.store.ts';
import { type FolderLook } from '../../../ipc/ipc.model.ts';
import { lettersOf } from '../../look/letters.model.ts';
import { ownLook } from '../folder-look.model.ts';
import { iconPickAtom } from '../../look/IconPickDialog.tsx';
import { MENU_ICONS } from '../../menus/menu-icons.ts';
import { type MenuItem } from '../../menus/menu.model.ts';
import { TAB_FIGURES, TAB_ICONS } from './icon-of.ts';
import { colorProps } from './tab-color.model.ts';
import { colorPickAtom } from './TabColorDialog.tsx';
import styles from './tabs.module.css';
import { placeOf } from '../../tab-config/tab-config.model.ts';
import { tabConfigAtom } from '../../tab-config/tab-config.store.ts';

const NO_LOOKS: readonly FolderLook[] = [];

/**
 * The name of a window, as the menus say it.
 *
 * @param label - the name the app gives it: `main`, or `vektora-N`
 * @param texts - the texts of the tabs
 *
 * @returns its name
 */
const windowName = (
	label: string,
	texts: { mainWindow: string; windowOf: (number: string) => string },
) =>
	label === 'main'
		? texts.mainWindow
		: texts.windowOf(label.replace(/^vektora-/u, ''));

/**
 * The menus of the tabs and of their groups: what a right click on one offers.
 *
 * @returns what builds the menu of a tab, and the menu of a group
 */
export const useTabMenus = () => {
	const texts = useAppTexts();
	const store = useStore();
	const dialogs = useDialogs();
	const focusTab = useSetAtom(focusTabAtom);
	const layout = useAtomValue(tabsLayoutAtom);
	const keys = useAtomValue(configOf('keybindings'))?.keybindings ?? {};
	const setRenaming = useSetAtom(renamingAtom);
	const dressTab = useSetAtom(dressTabAtom);
	const starTab = useSetAtom(starTabAtom);
	const closeTab = useSetAtom(closeTabAtom);
	const moveToWindow = useSetAtom(moveTabToWindowAtom);
	const otherWindows = useAtomValue(otherWindowsAtom);
	const closeOthers = useSetAtom(closeOtherTabsAtom);
	const duplicateTab = useSetAtom(duplicateTabAtom);
	const pickColor = useSetAtom(colorPickAtom);
	const pickIcon = useSetAtom(iconPickAtom);
	const saveAsProfile = useSetAtom(saveAsProfileAtom);
	const shiftTab = useSetAtom(shiftTabAtom);
	const assignTab = useSetAtom(assignTabAtom);
	const groupTab = useSetAtom(groupTabAtom);
	const updateGroup = useSetAtom(updateGroupAtom);
	const ungroup = useSetAtom(ungroupAtom);
	const closeGroup = useSetAtom(closeGroupAtom);
	const openClaude = useSetAtom(openClaudeAtom);
	const configure = useSetAtom(tabConfigAtom);
	const provider = useAtomValue(activeProviderAtom);
	const moveMenu = useMoveMenu();
	const { tabs: t } = texts;

	/**
	 * Opens Claude in the tab itself. One that is at work there is not closed without
	 * asking, and there is nothing to go on with while it is.
	 */
	const openHere = async (tab: Tab, folder: string, resume: boolean) => {
		const pane = tab.panes.find(({ id }) => id === tab.activePaneId);
		// the one of the tab, be it the main one
		const accountId = pane ? (pane.launch.accountId ?? '') : undefined;
		const isTerminal = pane?.kind === 'terminal' || pane?.kind === 'agent';

		// what shows something else stays where it is
		if (!pane || !isTerminal)
			return openClaude({ accountId, folder, resume });

		const isActive =
			pane.exitCode === undefined &&
			(pane.kind === 'agent' || store.get(claudePanesAtom).has(pane.id));

		if (isActive && resume) {
			focusTab(tab.id);
			toast(t.claudeActive, {
				description: t.claudeActiveHint,
				tone: 'warning',
			});

			return;
		}
		if (
			isActive &&
			!(await dialogs.confirm({
				confirmLabel: t.claudeReplaceConfirm,
				icon: 'refresh',
				message: t.claudeReplaceMessage,
				title: t.claudeActive,
			}))
		)
			return;

		await openClaude({ accountId, folder, inPlaceOf: pane.id, resume });
	};

	/** The colours as a submenu: each one a row with its swatch, the one in use checked. */
	const colors = (
		current: TabColor | undefined,
		choose: (color: TabColor | undefined) => void,
		canClear: boolean,
	): MenuItem => ({
		icon: MENU_ICONS.color,
		label: t.color,
		type: 'submenu',
		items: [
			...(canClear
				? [
						{
							id: 'color:none',
							checked: current === undefined,
							label: t.noColor,
							leading: <span className={styles.swatch} />,
							onSelect: () => choose(undefined),
						},
					]
				: []),
			...TAB_COLORS.map((color) => ({
				id: `color:${color}`,
				checked: current === color,
				label: t.colors[color],
				leading: <span className={styles.swatch} data-color={color} />,
				onSelect: () => choose(color),
			})),
			{ type: 'separator' },
			{
				id: 'color:other',
				checked: current?.startsWith('#') ?? false,
				label: t.otherColor,
				leading: (
					<span
						className={styles.swatch}
						data-any={current?.startsWith('#') ? undefined : true}
						{...colorProps(
							current?.startsWith('#') ? current : undefined,
						)}
					/>
				),
				onSelect: () => pickColor({ apply: choose, current }),
			},
		],
	});

	const mixColors = useSetAtom(mixGroupColorsAtom);
	const looks =
		useAtomValue(configOf('folderLooks'))?.folderLooks ?? NO_LOOKS;
	const keepLook = useSetAtom(keepFolderLookAtom);
	const isKeptAtOnce =
		useAtomValue(configOf('window'))?.window.keepTabLook === true;

	const freeTab = useSetAtom(freeTabAtom);
	const closeFiles = useSetAtom(closeFilesAtom);

	/** The icons to choose from: the usual ones in a row, and the rest behind them. */
	const iconItems = (
		current: string | undefined,
		choose: (icon: string | undefined) => void,
		seeAll: () => void,
	): MenuItem[] => [
		{
			isLabelHidden: true,
			label: t.icon,
			size: 'lg',
			type: 'row',
			items: [
				...TAB_ICONS.map((icon) => ({
					id: `icon:${icon}`,
					checked: current === icon,
					icon,
					label: icon,
					onSelect: () => choose(icon),
				})),
				...(current &&
				!lettersOf(current) &&
				!TAB_ICONS.some((icon) => icon === current)
					? [
							{
								id: 'icon:own',
								checked: true,
								label: current,
								leading: (
									<AnyIcon
										name={current}
										size='sm'
										usual='terminal'
									/>
								),
								onSelect: seeAll,
							},
						]
					: []),
			],
		},
		{ type: 'separator' },
		{
			id: 'icon:more',
			icon: MENU_ICONS.more,
			label: t.seeAll,
			onSelect: seeAll,
		},
	];

	/** What leaves a tab or a group as it comes. */
	const asItComes = (
		isOn: boolean,
		label: string,
		reset: () => void,
	): MenuItem => ({
		id: 'icon:default',
		checked: isOn,
		icon: MENU_ICONS.reset,
		label,
		onSelect: reset,
	});

	/** The icons of a group, as a submenu. */
	const groupIcons = (
		current: string | undefined,
		choose: (icon: string | undefined) => void,
	): MenuItem => ({
		icon: MENU_ICONS.icon,
		label: t.icon,
		type: 'submenu',
		items: [
			...iconItems(current, choose, () =>
				pickIcon({ apply: ({ icon }) => choose(icon), icon: current }),
			),
			asItComes(current === undefined, t.noIcon, () => choose(undefined)),
		],
	});

	/**
	 * What tells a tab apart, as a submenu: an icon or, where an agent can be, an avatar.
	 * An icon chosen takes the avatar away; an avatar leaves the icon, that shows while
	 * there is no agent and the avatar is the automatic one.
	 */
	const tabIcons = (tab: Tab): MenuItem => {
		const { agent, kind } = namingPane(tab);
		const { avatar, icon } = tab;
		const apply = (look: Pick<Tab, 'avatar' | 'icon'>) =>
			void dressTab({ tabId: tab.id, look });
		const seeAll = (mode: 'avatar' | 'icon') => () =>
			pickIcon({ apply, avatar, icon, mode });
		const chooseIcon = (next: string | undefined) =>
			apply({ avatar: undefined, icon: next });
		const reset = asItComes(!icon && !avatar, t.defaultIcon, () =>
			chooseIcon(undefined),
		);
		const isAgent = kind === 'agent' || kind === 'terminal';
		const own = isFigure(avatar) ? avatar : undefined;
		const figures = [
			...(own && !TAB_FIGURES.includes(own) ? [own] : []),
			...TAB_FIGURES,
		].slice(0, TAB_FIGURES.length);

		return {
			icon: MENU_ICONS.icon,
			label: t.icon,
			type: 'submenu',
			items: isAgent
				? [
						{
							initial: avatar ? 'avatar' : 'icon',
							label: t.icon,
							type: 'modes',
							modes: [
								{
									id: 'icon',
									label: t.icon,
									items: [
										...iconItems(
											icon,
											chooseIcon,
											seeAll('icon'),
										),
										reset,
									],
								},
								{
									id: 'avatar',
									label: t.avatar,
									items: [
										{
											isLabelHidden: true,
											label: t.avatar,
											size: 'lg',
											type: 'row',
											items: figures.map((figure) => ({
												id: `avatar:${figure}`,
												checked: avatar === figure,
												label: texts.avatars.names[
													figure
												],
												leading: (
													<AgentAvatar
														figure={figure}
														mood='running'
														size={32}
													/>
												),
												onSelect: () =>
													apply({
														avatar: figure,
														icon,
													}),
											})),
										},
										{ type: 'separator' },
										{
											id: 'avatar:auto',
											checked: avatar === 'auto',
											icon: MENU_ICONS.agent,
											label: agent
												? t.autoAvatar
												: t.avatarWithClaude,
											onSelect: () =>
												apply({ avatar: 'auto', icon }),
										},
										{
											id: 'avatar:more',
											icon: MENU_ICONS.more,
											label: t.seeAll,
											onSelect: seeAll('avatar'),
										},
										reset,
									],
								},
							],
						},
					]
				: [...iconItems(icon, chooseIcon, seeAll('icon')), reset],
		};
	};

	/** What keeps how a tab looks for its folder, so the next ones there open like it. */
	const folderLook = (tab: Tab, folder: string | undefined): MenuItem[] => {
		const { kind } = namingPane(tab);

		if (!folder || (kind !== 'terminal' && kind !== 'agent')) return [];

		const isKept = ownLook(looks, folder) !== undefined;

		return [
			// kept as it changes, there is nothing to ask for
			...(isKeptAtOnce
				? []
				: ([
						{
							id: 'folder-look',
							disabled:
								!tab.name &&
								!tab.color &&
								!tab.icon &&
								!tab.avatar,
							icon: MENU_ICONS.save,
							label: isKept
								? t.updateFolderLook
								: t.keepFolderLook,
							onSelect: () => {
								void keepLook({ look: tab, path: folder });
								toast(t.folderLookKept(folderName(folder)), {
									tone: 'success',
								});
							},
						},
					] satisfies MenuItem[])),
			...(isKept
				? ([
						{
							id: 'folder-look:forget',
							icon: MENU_ICONS.clear,
							label: t.forgetFolderLook,
							onSelect: () => void keepLook({ path: folder }),
						},
					] satisfies MenuItem[])
				: []),
		];
	};

	const tabMenu = (tab: Tab): MenuItem[] => {
		// read when it opens: what changes in the tabs meanwhile draws nothing
		const workspace = store.get(workspaceAtom);
		const strip = stripTabs(workspace);
		const index = strip.indexOf(tab);
		const named = namingPane(tab);
		const isTerminal = named.kind === 'terminal';
		const folder = named.cwd ?? named.launch.cwd;
		const { accountId } = named.launch;
		const others = workspace.groups.filter(({ id }) => id !== tab.groupId);
		const isAcross = layout === 'top';
		const edit: MenuItem[] = [
			{
				id: 'star',
				icon: tab.isStarred ? MENU_ICONS.unstar : MENU_ICONS.star,
				hint: shortcutLabel(keys.starTab),
				label: tab.isStarred ? t.unstar : t.star,
				onSelect: () => starTab(tab.id),
			},
			{
				id: 'rename',
				hint: 'F2',
				icon: MENU_ICONS.rename,
				label: t.rename,
				onSelect: () => setRenaming(tab.id),
			},
			...(isTerminal
				? ([
						{
							id: 'duplicate',
							icon: MENU_ICONS.duplicate,
							label: t.duplicate,
							onSelect: () => duplicateTab(tab.id),
						},
						{
							id: 'save-profile',
							icon: MENU_ICONS.save,
							label: t.saveAsProfile,
							onSelect: () =>
								void saveAsProfile(namingPane(tab).id),
						},
					] satisfies MenuItem[])
				: []),
		];
		const newGroup = (icon: IconName): MenuItem => ({
			id: 'group:new',
			icon,
			label: t.newGroup,
			onSelect: () =>
				groupTab({
					tabId: tab.id,
					name: t.groupName(workspace.groups.length + 1),
				}),
		});
		// with no group to go to or to leave, a new one is all there is: it needs no submenu
		const groups: MenuItem =
			others.length === 0 && !tab.groupId
				? newGroup(MENU_ICONS.group)
				: {
						icon: MENU_ICONS.group,
						label: t.group,
						type: 'submenu',
						items: [
							newGroup(MENU_ICONS.add),
							...others.map((group): MenuItem => ({
								id: `group:${group.id}`,
								label: `${t.addToGroup}: ${group.name}`,
								leading: (
									<span
										className={styles.swatch}
										{...colorProps(group.color)}
									/>
								),
								onSelect: () =>
									assignTab({
										groupId: group.id,
										tabId: tab.id,
									}),
							})),
							...(tab.groupId
								? ([
										{ type: 'separator' },
										{
											id: 'group:none',
											icon: MENU_ICONS.ungroup,
											label: t.removeFromGroup,
											onSelect: () =>
												assignTab({ tabId: tab.id }),
										},
									] satisfies MenuItem[])
								: []),
						],
					};
		// every place a tab can be taken to: along the strip, a bar, another window
		const moves: MenuItem = {
			icon: MENU_ICONS.moveTo,
			label: t.moveTo,
			type: 'submenu',
			items: [
				{
					id: 'move:back',
					disabled: index <= 0 && !tab.groupId,
					icon: isAcross ? MENU_ICONS.moveLeft : MENU_ICONS.moveUp,
					label: isAcross ? t.moveLeft : t.moveUp,
					onSelect: () => shiftTab({ tabId: tab.id, step: -1 }),
				},
				{
					id: 'move:forward',
					disabled: index === strip.length - 1 && !tab.groupId,
					icon: isAcross ? MENU_ICONS.moveRight : MENU_ICONS.moveDown,
					label: isAcross ? t.moveRight : t.moveDown,
					onSelect: () => shiftTab({ tabId: tab.id, step: 1 }),
				},
				{ type: 'separator' },
				{
					items: moveMenu(tab.id, undefined, true),
					label: texts.layout.stayOnShow,
					type: 'group',
				},
				{ type: 'separator' },
				{
					id: 'new-window',
					icon: MENU_ICONS.newWindow,
					label: t.moveToNewWindow,
					onSelect: () => void moveToWindow({ tabId: tab.id }),
				},
				...otherWindows.map((target): MenuItem => ({
					id: `window:${target}`,
					icon: MENU_ICONS.moveTo,
					label: t.moveToWindow(windowName(target, t)),
					onSelect: () =>
						void moveToWindow({ tabId: tab.id, target }),
				})),
				...(tab.parentId
					? ([
							{
								id: 'free',
								icon: MENU_ICONS.takeOut,
								label: t.freeFile,
								onSelect: () => freeTab(tab.id),
							},
						] satisfies MenuItem[])
					: []),
			],
		};

		const place =
			isTerminal || named.kind === 'agent'
				? placeOf(named, store.get(harnessesAtom))
				: undefined;

		return [
			...(place
				? ([
						{
							id: 'configure',
							icon: MENU_ICONS.configure,
							label: texts.tabConfig.open(
								place.harness !== undefined,
							),
							onSelect: () => configure({ tabId: tab.id }),
						},
						{ type: 'separator' },
					] satisfies MenuItem[])
				: []),
			...edit,
			{ type: 'separator' },
			colors(
				tab.color,
				(color) => void dressTab({ tabId: tab.id, look: { color } }),
				true,
			),
			tabIcons(tab),
			...folderLook(tab, folder),
			groups,
			moves,
			...(provider && folder
				? ([
						{ type: 'separator' },
						{
							id: 'claude',
							icon: MENU_ICONS.agent,
							label: t.openClaude,
							onSelect: () => void openHere(tab, folder, false),
						},
						{
							id: 'claude-continue',
							icon: MENU_ICONS.agentContinue,
							label: t.continueClaude,
							onSelect: () => void openHere(tab, folder, true),
						},
					] satisfies MenuItem[])
				: []),
			{ type: 'separator' },
			{
				id: 'close',
				icon: MENU_ICONS.close,
				label: t.close,
				hint:
					tab.panes.length === 1
						? shortcutLabel(keys.closePane)
						: undefined,
				onSelect: () => closeTab(tab.id),
			},
			...(workspace.tabs.some(({ parentId }) => parentId === tab.id)
				? ([
						{
							id: 'close-files',
							icon: MENU_ICONS.closeOthers,
							label: t.closeFiles,
							onSelect: () => closeFiles(tab.id),
						},
					] satisfies MenuItem[])
				: []),
			{
				id: 'close-others',
				disabled: strip.length < 2,
				icon: MENU_ICONS.closeOthers,
				label: t.closeOthers,
				onSelect: () => closeOthers(tab.id),
			},
		];
	};

	const groupMenu = (group: TabGroup): MenuItem[] => [
		{
			id: 'rename',
			hint: 'F2',
			icon: MENU_ICONS.rename,
			label: t.renameGroup,
			onSelect: () => setRenaming(group.id),
		},
		{ type: 'separator' },
		colors(
			group.color,
			(color) =>
				updateGroup({
					groupId: group.id,
					change: { color: color ?? group.color },
				}),
			false,
		),
		groupIcons(group.icon, (icon) =>
			updateGroup({ groupId: group.id, change: { icon } }),
		),
		{
			id: 'mix-colors',
			icon: MENU_ICONS.mix,
			label: t.mixColors,
			onSelect: () => {
				const undo = mixColors(group.id);

				toast(t.colorsMixed, {
					action: { label: t.undo, onSelect: undo },
					tone: 'success',
				});
			},
		},
		{
			id: 'fold',
			icon: group.collapsed ? MENU_ICONS.expand : MENU_ICONS.collapse,
			label: group.collapsed ? t.expand : t.collapse,
			onSelect: () =>
				updateGroup({
					groupId: group.id,
					change: { collapsed: !group.collapsed },
				}),
		},
		{
			id: 'ungroup',
			icon: MENU_ICONS.ungroup,
			label: t.ungroup,
			onSelect: () => ungroup(group.id),
		},
		{ type: 'separator' },
		{
			id: 'close',
			icon: MENU_ICONS.close,
			label: t.closeGroup,
			tone: 'danger',
			onSelect: () => closeGroup(group.id),
		},
	];

	return { groupMenu, tabMenu, title: tabTitle };
};
