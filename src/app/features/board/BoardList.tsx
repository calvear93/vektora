import {
	type ComponentProps,
	type KeyboardEvent,
	type ReactNode,
	useEffect,
	useRef,
} from 'react';
import styles from './BoardList.module.css';

/**
 * Moves the choice of a list with the arrows, from the list or from the field that
 * filters it.
 *
 * @param event - the key
 * @param count - how many there are
 * @param chosen - the one that is chosen, by its place
 * @param choose - chooses another
 */
export const chooseByKey = (
	event: KeyboardEvent,
	count: number,
	chosen: number,
	choose: (index: number) => void,
) => {
	const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];

	if (!step || count === 0 || event.altKey || event.ctrlKey || event.metaKey)
		return;

	event.preventDefault();
	choose(Math.min(Math.max(chosen + step, 0), count - 1));
};

/**
 * One of the things a board offers, in its side: what it is and a line about it, with
 * what goes before and after them.
 *
 * @param props - board item props
 *
 * @returns board item
 */
export const BoardItem = ({
	className = '',
	detail,
	isChosen,
	leading,
	title,
	trailing,
	...props
}: BoardItemProps) => {
	const item = useRef<HTMLButtonElement>(null);

	// the one that is chosen with the arrows of the field is kept in sight: once, when it
	// is chosen, and not each time it is drawn, which would fight who scrolls the list
	useEffect(() => {
		if (isChosen) item.current?.scrollIntoView({ block: 'nearest' });
	}, [isChosen]);

	return (
		<button
			aria-current={isChosen || undefined}
			className={`${styles.item} ${className}`}
			data-board-item
			ref={item}
			type='button'
			{...props}
		>
			{leading && <span className={styles.leading}>{leading}</span>}
			<span className={styles.text}>
				<span className={styles.title}>{title}</span>
				{detail && <span className={styles.detail}>{detail}</span>}
			</span>
			{trailing && <span className={styles.trailing}>{trailing}</span>}
		</button>
	);
};

export interface BoardItemProps extends Omit<
	ComponentProps<'button'>,
	'title'
> {
	isChosen: boolean;
	title: ReactNode;
	detail?: ReactNode;
	leading?: ReactNode;
	trailing?: ReactNode;
}

/** Some of the things a board offers, under a name when they have one. */
export const BoardGroup = ({
	children,
	label,
}: {
	children: ReactNode;
	label?: ReactNode;
}) => (
	<section className={styles.group}>
		{label && <h3 className={styles.label}>{label}</h3>}
		{children}
	</section>
);
