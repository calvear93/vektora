import {
	Button,
	DropdownMenu,
	DropdownMenuGroup,
	Tooltip,
} from '#libs/ui-core';
import { useAtomValue, useSetAtom } from 'jotai';
import { type ReactNode, useState } from 'react';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import {
	activeProviderAtom,
	orderedHarnessesAtom,
	canOpenAgentAtom,
	startAgentAtom,
} from '../../agents/agents.store.ts';
import { HarnessMark } from '../../agents/HarnessMark.tsx';
import { MENU_ICONS } from '../../menus/menu-icons.ts';
import { MenuEntry } from '../../menus/menu.model.ts';
import { ProfileIcon } from '../../profile-icon/ProfileIcon.tsx';
import { useAppActions } from '../../shortcuts/actions.hook.ts';
import { shellsAtom } from '../workspace.store.ts';
import { useNewTabMenu } from './new-tab-menu.hook.tsx';

/** How many of each kind the menu offers before it is asked for more. */
const QUICK_ITEMS = 5;

interface QuickGroupProps<T> {
	items: readonly T[];
	label: string;
	children: (item: T) => ReactNode;
}

/**
 * A group of the menu that shows its first items, and the others when asked.
 *
 * @param props - quick group props
 *
 * @returns quick group
 */
const QuickGroup = <T,>({ children, items, label }: QuickGroupProps<T>) => {
	const texts = useAppTexts().titleBar;
	const [isWhole, setWhole] = useState(false);
	// one item more is as tall as the way to see it
	const isLong = items.length > QUICK_ITEMS + 1;
	const listed = isLong && !isWhole ? items.slice(0, QUICK_ITEMS) : items;

	return (
		<DropdownMenuGroup label={label}>
			{listed.map(children)}
			{isLong && (
				<MenuEntry
					icon={isWhole ? MENU_ICONS.collapse : MENU_ICONS.expand}
					keepsOpen
					onSelect={() => setWhole(!isWhole)}
				>
					{isWhole
						? texts.showLess
						: texts.showMore(items.length - QUICK_ITEMS)}
				</MenuEntry>
			)}
		</DropdownMenuGroup>
	);
};

/**
 * What opens a new tab: a button for the default shell and a menu to choose what
 * else: another profile, or an agent of one of the harnesses.
 *
 * @param props - new tab button props
 * @param props.isMenu - only the menu: the button is somewhere else
 *
 * @returns new tab button
 */
export const NewTabButton = ({ isMenu = false }: { isMenu?: boolean }) => {
	const texts = useAppTexts();
	const actions = useAppActions();
	const openMenu = useNewTabMenu();
	const shells = useAtomValue(shellsAtom);
	const provider = useAtomValue(activeProviderAtom);
	const canOpen = useAtomValue(canOpenAgentAtom);
	const startAgent = useSetAtom(startAgentAtom);
	const harnesses = useAtomValue(orderedHarnessesAtom) ?? [];

	return (
		<>
			{!isMenu && (
				<Tooltip content={texts.titleBar.newTab} describes={false}>
					<Button
						icon='plus'
						iconOnly
						onClick={() => actions.newTab()}
						onContextMenu={openMenu}
						size='sm'
						variant='ghost'
					>
						{texts.titleBar.newTab}
					</Button>
				</Tooltip>
			)}
			{(shells.length > 1 || harnesses.length > 0) && (
				<DropdownMenu
					icon='chevron-down'
					label={texts.titleBar.newTabMenu}
					variant='ghost'
				>
					<QuickGroup
						items={shells}
						label={texts.commands.groupTerminal}
					>
						{(shell) => (
							<MenuEntry
								key={shell.id}
								leading={<ProfileIcon profile={shell} />}
								onSelect={() => actions.newTab(shell)}
							>
								{shell.label}
							</MenuEntry>
						)}
					</QuickGroup>
					{harnesses.length > 0 && (
						<QuickGroup
							items={harnesses}
							label={texts.titleBar.newAgent}
						>
							{(harness) => (
								<MenuEntry
									disabled={!canOpen}
									key={harness.id}
									leading={<HarnessMark harness={harness} />}
									onSelect={() =>
										void startAgent({ harness })
									}
								>
									{harness.name}
								</MenuEntry>
							)}
						</QuickGroup>
					)}
				</DropdownMenu>
			)}
		</>
	);
};
