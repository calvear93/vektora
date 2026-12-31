import { Icon, Tooltip } from '#libs/ui-core';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import styles from './TerminalButton.module.css';

export interface TerminalButtonProps {
	/** Only its plate, whatever the room there is. */
	isSmall?: boolean;
	onClick: () => void;
}

/**
 * Leaves what Claude asks to its terminal. It is a small console, told by its drawing
 * alone: where there is little room, that is all of it.
 *
 * @param props - terminal button props
 *
 * @returns terminal button
 */
export const TerminalButton = ({ isSmall, onClick }: TerminalButtonProps) => {
	const text = useAppTexts().asks.inTerminal;

	return (
		<Tooltip content={text} describes={false}>
			<button
				aria-label={text}
				className={styles.button}
				data-small={isSmall || undefined}
				onClick={onClick}
				type='button'
			>
				<span className={styles.plate}>
					<Icon name='terminal' size='sm' />
				</span>
				<span className={styles.text}>{text}</span>
			</button>
		</Tooltip>
	);
};
