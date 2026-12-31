import { useAtomValue, useSetAtom } from 'jotai';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { type Harness } from '../../ipc/ipc.model.ts';
import { ACCESS_MODES, entryMode } from '../claude/access.model.ts';
import { useAccountItems } from '../claude/accounts/account-items.hook.tsx';
import { changeAccessOfAtom } from '../claude/claude.store.ts';
import { configOf } from '../../store/config.store.ts';
import { ModeMark } from './bar/SessionMark.tsx';
import { useWorktrees } from '../git/worktree.hook.ts';
import { MENU_ICONS } from '../menus/menu-icons.ts';
import { type MenuItem } from '../menus/menu.model.ts';
import {
	activeProviderAtom,
	shiftPinAtom,
	shownPinsAtom,
	startAgentAtom,
	togglePinAtom,
} from './agents.store.ts';
import { tabConfigAtom } from '../tab-config/tab-config.store.ts';

/**
 * What can be done with a harness, wherever it is listed.
 *
 * @param onStart - called when an agent of it is about to start
 *
 * @returns the entries of its menu
 */
export const useHarnessMenu = (onStart?: () => void) => {
	const { agentBar, agents: texts, tabs } = useAppTexts();
	const access = useAtomValue(configOf('agents'))?.agents.access;
	const changeAccess = useSetAtom(changeAccessOfAtom);
	const provider = useAtomValue(activeProviderAtom);
	const pins = useAtomValue(shownPinsAtom);
	const startAgent = useSetAtom(startAgentAtom);
	const togglePin = useSetAtom(togglePinAtom);
	const shiftPin = useSetAtom(shiftPinAtom);
	const configure = useSetAtom(tabConfigAtom);
	const { open: openApart } = useWorktrees();
	const accountItems = useAccountItems();

	return (harness: Harness): MenuItem[] => {
		const place = pins.indexOf(harness.id);
		const isPinned = place !== -1;
		const mode = entryMode(access?.[harness.path]?.mode);
		const modeName = (value: string) => agentBar.modes[value] ?? value;

		return [
			{
				id: 'start',
				disabled: !provider,
				icon: MENU_ICONS.run,
				label: texts.startClaude,
				onSelect: () => {
					onStart?.();
					void startAgent({ harness, opening: 'claude' });
				},
			},
			{
				disabled: !provider,
				icon: MENU_ICONS.run,
				label: texts.startInMode,
				type: 'submenu',
				items: ACCESS_MODES.map((value) => ({
					id: `start-in:${value}`,
					label: modeName(value),
					leading: <ModeMark mode={value} />,
					onSelect: () => {
						onStart?.();
						void startAgent({
							harness,
							mode: value,
							opening: 'claude',
						});
					},
				})),
			},
			...accountItems(texts.startWith, 'start-with', (accountId) => {
				onStart?.();
				void startAgent({ accountId, harness, opening: 'claude' });
			}),
			{
				id: 'terminal',
				icon: MENU_ICONS.terminal,
				label: texts.onlyTerminal,
				onSelect: () => {
					onStart?.();
					void startAgent({ harness, opening: 'terminal' });
				},
			},
			{
				id: 'worktree',
				disabled: !provider,
				icon: MENU_ICONS.agentApart,
				label: texts.startApart,
				onSelect: () => {
					onStart?.();
					void openApart({
						color: harness.color,
						folder: harness.path,
						name: harness.name,
					});
				},
			},
			{ type: 'separator' },
			{
				label: texts.entryMode,
				leading: <ModeMark mode={mode ?? ''} />,
				type: 'submenu',
				items: [undefined, ...ACCESS_MODES].map((value) => ({
					id: `mode:${value ?? 'usual'}`,
					checked: value === mode,
					label: value ? modeName(value) : texts.modeOfClaude,
					leading: <ModeMark mode={value ?? ''} />,
					onSelect: () =>
						void changeAccess(harness.path, () => ({
							mode: value ?? '',
						})),
				})),
			},
			{
				id: 'pin',
				checked: isPinned,
				icon: MENU_ICONS.pin,
				isSwitch: true,
				label: texts.pin,
				onSelect: () => void togglePin(harness.id),
			},
			...(isPinned
				? ([
						{
							id: 'up',
							disabled: place === 0,
							icon: MENU_ICONS.moveUp,
							label: tabs.moveUp,
							onSelect: () =>
								void shiftPin({ id: harness.id, step: -1 }),
						},
						{
							id: 'down',
							disabled: place === pins.length - 1,
							icon: MENU_ICONS.moveDown,
							label: tabs.moveDown,
							onSelect: () =>
								void shiftPin({ id: harness.id, step: 1 }),
						},
					] satisfies MenuItem[])
				: []),
			{ type: 'separator' },
			{
				id: 'configure',
				icon: MENU_ICONS.configure,
				label: texts.configure,
				onSelect: () => configure({ harnessId: harness.id }),
			},
		];
	};
};
