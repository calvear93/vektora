import { Button } from '#libs/ui-core';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { useMoreOnScroll } from './more-on-scroll.hook.ts';
import styles from './MoreRow.module.css';

/** Props of the end of a list that has more. */
export interface MoreRowProps {
	/** How many the list has now. */
	count: number;
	/** Whether it is asked for as it comes near; if not, only by pressing it. */
	isAuto?: boolean;
	/** Whether more is on its way. */
	isLoading?: boolean;
	onMore: () => void;
}

/**
 * The end of a list that has more: it is asked for as it comes near, or by pressing it.
 *
 * @param props - how many there are, and what asks for more
 *
 * @returns button
 */
export const MoreRow = ({
	count,
	isAuto = true,
	isLoading = false,
	onMore,
}: MoreRowProps) => {
	const end = useMoreOnScroll<HTMLDivElement>(
		() => {
			if (!isLoading) onMore();
		},
		isAuto ? count : null,
	);
	const texts = useAppTexts().lists;

	return (
		<div className={styles.more} ref={end}>
			<Button
				loading={isLoading}
				onClick={() => onMore()}
				size='sm'
				variant='ghost'
			>
				{texts.more}
			</Button>
		</div>
	);
};
