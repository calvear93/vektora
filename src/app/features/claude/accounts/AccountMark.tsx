import { useAtomValue } from 'jotai';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import { colorProps } from '../../workspace/tabs/tab-color.model.ts';
import { isTabColor } from '../../workspace/tabs.model.ts';
import { accountsAtom } from './accounts.store.ts';
import styles from './Accounts.module.css';

export interface AccountMarkProps {
	/** The account; nothing, or empty, for the main one. */
	id: string | undefined;
	/** Its name goes beside its colour. */
	isNamed?: boolean;
}

/**
 * The account of Claude something runs with, by its colour. The main one has no mark, and
 * one that is not on the list any more says so.
 *
 * @param props - account mark props
 *
 * @returns account mark; nothing for the main one
 */
export const AccountMark = ({ id, isNamed = false }: AccountMarkProps) => {
	const texts = useAppTexts().accounts;
	const account = useAtomValue(accountsAtom).find((one) => one.id === id);

	if (!id) return null;

	const name = account?.label ?? texts.gone;

	return (
		<span
			aria-label={isNamed ? undefined : texts.of(name)}
			className={styles.mark}
			data-account={id}
			data-gone={account ? undefined : ''}
			role={isNamed ? undefined : 'img'}
			title={texts.of(name)}
			{...colorProps(
				isTabColor(account?.color) ? account.color : undefined,
			)}
		>
			<i aria-hidden />
			{isNamed && name}
		</span>
	);
};
