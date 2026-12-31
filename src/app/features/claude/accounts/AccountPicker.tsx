import { Select, SettingsGroup, SettingsRow } from '#libs/ui-core';
import { useAtom, useAtomValue } from 'jotai';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import { MAIN_ACCOUNT } from './accounts.model.ts';
import { accountsAtom, shownAccountAtom } from './accounts.store.ts';

/**
 * The account whose settings are on show under it.
 *
 * @returns account picker; nothing with only the main one
 */
export const AccountPicker = () => {
	const texts = useAppTexts().accounts;
	const accounts = useAtomValue(accountsAtom);
	const [shown, setShown] = useAtom(shownAccountAtom);

	if (accounts.length === 0) return null;

	return (
		<SettingsGroup>
			<SettingsRow hint={texts.accountHint} label={texts.account}>
				<Select
					onChange={(event) => setShown(event.target.value)}
					options={[
						{ label: texts.main, value: MAIN_ACCOUNT },
						...accounts.map(({ id, label }) => ({
							label,
							value: id,
						})),
					]}
					value={shown}
				/>
			</SettingsRow>
		</SettingsGroup>
	);
};
