import { useAtomValue } from 'jotai';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import { type MenuItem } from '../../menus/menu.model.ts';
import { AccountMark } from './AccountMark.tsx';
import { MAIN_ACCOUNT } from './accounts.model.ts';
import { accountsAtom } from './accounts.store.ts';

/**
 * A submenu to do something with one of the accounts of Claude.
 *
 * @returns what makes its entry, given its name; no entry with only the main account
 */
export const useAccountItems = () => {
	const texts = useAppTexts().accounts;
	const accounts = useAtomValue(accountsAtom);

	return (
		label: string,
		prefix: string,
		onChoose: (accountId: string) => void,
	): MenuItem[] =>
		accounts.length === 0
			? []
			: [
					{
						icon: 'user',
						label,
						type: 'submenu',
						items: [
							{ id: MAIN_ACCOUNT, label: texts.main },
							...accounts,
						].map(({ id, label: name }) => ({
							id: `${prefix}:${id || 'main'}`,
							label: name,
							// its name is what the entry says
							leading: (
								<span aria-hidden>
									<AccountMark id={id} />
								</span>
							),
							onSelect: () => onChoose(id),
						})),
					},
				];
};
