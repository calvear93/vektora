import { Button, Popover } from '#libs/ui-core';
import { useAtomValue, useSetAtom } from 'jotai';
import { useState } from 'react';
import { PaneProfileIcon } from '../../features/workspace/tabs/PaneProfileIcon.tsx';
import {
	activePaneAtom,
	openTerminalAtom,
} from '../../features/workspace/workspace.store.ts';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { type ShellProfile } from '../../ipc/ipc.model.ts';
import { configOf } from '../../store/config.store.ts';
import { ShellLinkFact } from './ShellLinkFact.tsx';
import styles from './StatusBar.module.css';

/** The icon of the bar is as large as the others. */
const ICON = 14;

/**
 * What kind of terminal the current one is, told by its icon: PowerShell, Command Prompt,
 * WSL. Pressed, it says its name, what it runs and where, and opens another one like it.
 *
 * @returns shell status; nothing when the current pane is not a terminal
 */
export const ShellStatus = () => {
	const texts = useAppTexts().runtime;
	const pane = useAtomValue(activePaneAtom);
	const shells = useAtomValue(configOf('shells'))?.shells;
	const openTerminal = useSetAtom(openTerminalAtom);
	const [isOpen, setOpen] = useState(false);

	if (pane?.kind !== 'terminal') return null;

	const { args, command, cwd, env } = pane.launch;
	const known = shells?.find(({ id }) => id === pane.profileId);
	// the profile is gone: the terminal still says what it runs
	const profile: ShellProfile = known ?? {
		id: pane.profileId ?? '',
		args,
		color: '',
		command,
		cwd: '',
		disabled: false,
		env: env ?? {},
		icon: '',
		label: command.split(/[/\\]/u).at(-1) ?? command,
	};
	const folder = pane.cwd ?? cwd;

	return (
		<Popover
			className={styles.shell}
			label={texts.shell}
			onOpenChange={setOpen}
			open={isOpen}
			renderTrigger={(props) => (
				<button
					{...props}
					aria-label={texts.shellOf(profile.label)}
					className={styles.item}
					data-priority='first'
					data-status-shell
					title={texts.shellOf(profile.label)}
					type='button'
				>
					<PaneProfileIcon pane={pane} size={ICON} />
				</button>
			)}
		>
			<div className={styles.panel}>
				<h2 className={styles.panelTitle}>{texts.shell}</h2>
				<dl className={styles.facts}>
					<div>
						<dt>{texts.profile}</dt>
						<dd>{known ? known.label : texts.profileGone}</dd>
					</div>
					<div>
						<dt>{texts.command}</dt>
						<dd>
							<code>{[command, ...args].join(' ')}</code>
						</dd>
					</div>
					{folder && (
						<div>
							<dt>{texts.folder}</dt>
							<dd>{folder}</dd>
						</div>
					)}
					<ShellLinkFact pane={pane} />
				</dl>
				<Button
					icon='plus'
					onClick={() => {
						openTerminal(profile, folder);
						setOpen(false);
					}}
					size='sm'
					variant='outlined'
				>
					{texts.another}
				</Button>
			</div>
		</Popover>
	);
};
