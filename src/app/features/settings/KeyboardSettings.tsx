import {
	Button,
	SettingsGroup,
	SettingsRow,
	Switch,
} from '#libs/ui-core';
import { useAtomValue, useSetAtom } from 'jotai';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import {
	draftOf,
	configInfoAtom,
	updateDraftAtom,
} from '../../store/config.store.ts';
import { type Action } from '../shortcuts/keybindings.ts';
import { KEY_GROUPS, type KeyGroup } from './keys.model.ts';
import { ShortcutRow } from './ShortcutRow.tsx';

/**
 * The shortcuts of the app: each is changed by pressing the new one, and goes back to the
 * one it came with.
 *
 * @param props - keyboard settings props
 * @param props.of - the group of shortcuts on show
 *
 * @returns the settings of the keyboard
 */
export const KeyboardSettings = ({ of }: { of: KeyGroup }) => {
	const texts = useAppTexts().keyboard;
	const config = useAtomValue(draftOf('keybindings', 'terminal'));
	const shipped = useAtomValue(configInfoAtom)?.keybindings ?? {};
	const updateConfig = useSetAtom(updateDraftAtom);
	const bindings = config?.keybindings ?? {};
	const isShipped = (action: Action) =>
		(bindings[action] ?? '') === (shipped[action] ?? '');

	const give = (changes: Partial<Record<Action, string>>) =>
		void updateConfig((current) => ({
			...current,
			keybindings: { ...current.keybindings, ...changes },
		}));

	if (!config) return null;

	return (
		<>
			{Object.entries(KEY_GROUPS)
				.filter(([group]) => group === of)
				.map(([group, actions]) => (
					<SettingsGroup
						key={group}
						title={texts.groups[group as keyof typeof KEY_GROUPS]}
					>
						{actions.map((action) => (
							<ShortcutRow action={action} key={action} />
						))}
						{group === 'find' && (
							<SettingsRow
								hint={texts.recentKeyHint}
								label={texts.recentKey}
							>
								<Switch
									checked={
										config.terminal.recentKey !== 'outside'
									}
									onChange={(event) => {
										const recentKey = event.target.checked
											? 'always'
											: 'outside';

										void updateConfig((current) => ({
											...current,
											terminal: {
												...current.terminal,
												recentKey,
											},
										}));
									}}
								/>
							</SettingsRow>
						)}
					</SettingsGroup>
				))}
			{of === 'find' && (
				<SettingsGroup>
					<SettingsRow hint={texts.resetHint} label={texts.reset}>
						<Button
							disabled={Object.values(KEY_GROUPS)
								.flat()
								.every(isShipped)}
							icon='undo'
							onClick={() =>
								give(
									Object.fromEntries(
										Object.values(KEY_GROUPS)
											.flat()
											.map((action) => [
												action,
												shipped[action] ?? '',
											]),
									),
								)
							}
							size='sm'
							variant='outlined'
						>
							{texts.reset}
						</Button>
					</SettingsRow>
				</SettingsGroup>
			)}
		</>
	);
};
