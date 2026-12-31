import { Button, DropdownMenu, Tooltip } from '#libs/ui-core';
import { useSetAtom } from 'jotai';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import { type AgentShortcut, type Harness } from '../../../ipc/ipc.model.ts';
import { LookMark } from '../../look/LookMark.tsx';
import { MENU_ICONS } from '../../menus/menu-icons.ts';
import { MenuEntry, showMenu } from '../../menus/menu.model.ts';
import {
	shortcutDialogAtom,
	styleHarnessAtom,
} from '../agents.store.ts';
import {
	iconOfShortcut,
	SHORTCUTS_MAX,
	shortcutUse,
	withUse,
} from './shortcuts.model.ts';
import styles from './AgentBar.module.css';
import { tabConfigAtom } from '../../tab-config/tab-config.store.ts';

export interface ShortcutsProps {
	harness: Harness;
	/** Whether the agent takes what is written to it now. */
	isFree: boolean;
	/** How many have room; the rest are behind a button. */
	room: number;
	onUse: (shortcut: AgentShortcut) => void;
}

/**
 * The shortcuts of a harness in the bar of its agents: each writes a command or a text.
 * The right click changes one, and the last button adds another.
 *
 * @param props - shortcuts props
 *
 * @returns shortcuts
 */
export const Shortcuts = ({ harness, isFree, onUse, room }: ShortcutsProps) => {
	const { agentBar: barTexts, shortcuts: texts } = useAppTexts();
	const edit = useSetAtom(shortcutDialogAtom);
	const openHarness = useSetAtom(tabConfigAtom);
	const styleHarness = useSetAtom(styleHarnessAtom);
	const { id, shortcuts } = harness;
	const inBar = shortcuts.slice(0, room);
	const rest = shortcuts.slice(room);

	const hints = { ask: texts.asks, draft: texts.drafts, send: texts.sends };
	const hintOf = (shortcut: AgentShortcut) => (
		<>
			<b>{shortcut.label}</b>
			<br />
			<code>{shortcut.text}</code>
			<br />
			{isFree ? hints[shortcutUse(shortcut)] : barTexts.busy}
		</>
	);

	return (
		<>
			{inBar.map((shortcut, index) => (
				<Tooltip
					content={hintOf(shortcut)}
					key={`${index}:${shortcut.text}`}
				>
					<button
						aria-disabled={!isFree || undefined}
						aria-label={shortcut.label}
						className={styles.shortcut}
						data-shortcut={shortcut.text}
						onClick={isFree ? () => onUse(shortcut) : undefined}
						onContextMenu={(event) => {
							// it is not the menu of the terminal
							event.stopPropagation();
							showMenu(event, [
								{
									id: 'edit',
									icon: MENU_ICONS.edit,
									label: texts.edit,
									onSelect: () =>
										edit({ harnessId: id, index }),
								},
								...(shortcut.isDraft
									? []
									: [
											{
												id: 'ask',
												icon: MENU_ICONS.askFirst,

												checked: shortcut.asksFirst,
												label: texts.askFirst,
												onSelect: () =>
													void styleHarness({
														id,
														look: {
															shortcuts:
																shortcuts.with(
																	index,
																	{
																		...shortcut,
																		...withUse(
																			shortcut.asksFirst
																				? 'send'
																				: 'ask',
																		),
																	},
																),
														},
													}),
											},
										]),
								{
									id: 'all',
									icon: MENU_ICONS.configure,
									label: texts.all,
									onSelect: () => openHarness({ harnessId: id, part: 'shortcuts' }),
								},
								{ type: 'separator' },
								{
									id: 'remove',
									icon: MENU_ICONS.remove,
									label: texts.remove,
									tone: 'danger',
									onSelect: () =>
										void styleHarness({
											id,
											look: {
												shortcuts: shortcuts.toSpliced(
													index,
													1,
												),
											},
										}),
								},
							]);
						}}
						type='button'
					>
						<LookMark icon={iconOfShortcut(shortcut)} />
					</button>
				</Tooltip>
			))}
			{rest.length > 0 && (
				<DropdownMenu
					label={texts.rest(rest.length)}
					renderTrigger={(props) => (
						<button
							{...props}
							aria-label={texts.rest(rest.length)}
							className={styles.shortcut}
							title={texts.rest(rest.length)}
							type='button'
						>
							+{rest.length}
						</button>
					)}
				>
					{rest.map((shortcut, index) => (
						<MenuEntry
							disabled={!isFree}
							leading={
								<LookMark icon={iconOfShortcut(shortcut)} />
							}
							key={`${index}:${shortcut.text}`}
							onSelect={() => onUse(shortcut)}
						>
							{shortcut.label}
						</MenuEntry>
					))}
				</DropdownMenu>
			)}
			{shortcuts.length < SHORTCUTS_MAX && (
				<Button
					className={styles.tool}
					icon='plus'
					iconOnly
					onClick={() => edit({ harnessId: id })}
					size='sm'
					variant='ghost'
				>
					{texts.add}
				</Button>
			)}
		</>
	);
};
