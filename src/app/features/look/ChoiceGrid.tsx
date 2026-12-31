import { type KeyboardEvent, type ReactNode, useRef, useState } from 'react';
import styles from './look.module.css';

/** How many rows are drawn at first, and each time the end of them is near. */
const ROWS = 24;

export interface Choice<T extends string> {
	id: T;
	drawing: ReactNode;
	label: string;
}

export interface ChoiceGridProps<T extends string> {
	choices: ReadonlyArray<Choice<T>>;
	/** How many to a row. */
	columns: number;
	label: string;
	value: string;
	/** It is as tall as what it holds: something around it scrolls. */
	isWhole?: boolean;
	onChoose: (id: T) => void;
}

/**
 * Many small drawings to choose one of. It is one stop of the Tab key: the arrows move
 * from one to another, by row and by column.
 *
 * @param props - choice grid props
 *
 * @returns choice grid
 */
export const ChoiceGrid = <T extends string>({
	choices,
	columns,
	isWhole = false,
	label,
	onChoose,
	value,
}: ChoiceGridProps<T>) => {
	const grid = useRef<HTMLDivElement>(null);
	const chosen = choices.findIndex(({ id }) => id === value);
	// the one chosen is drawn from the start, wherever it is
	const [count, setCount] = useState(
		() => (ROWS + Math.ceil((chosen + 1) / columns)) * columns,
	);
	const shown = isWhole ? choices : choices.slice(0, count);
	const drawMore = () => setCount((drawn) => drawn + ROWS * columns);

	const move = (event: KeyboardEvent) => {
		const step = {
			ArrowDown: columns,
			ArrowLeft: -1,
			ArrowRight: 1,
			ArrowUp: -columns,
		}[event.key];
		const buttons = [...(grid.current?.children ?? [])];
		const at = buttons.indexOf(document.activeElement!);
		const next = step === undefined ? undefined : buttons[at + step];

		if (step !== undefined) event.preventDefault();
		if (next instanceof HTMLElement) next.focus();
		if (!isWhole && at + columns * 3 > count) drawMore();
	};

	return (
		<div
			aria-label={label}
			className={styles.grid}
			data-whole={isWhole || undefined}
			onScroll={({ currentTarget: list }) => {
				if (
					count < choices.length &&
					list.scrollTop + list.clientHeight * 2 > list.scrollHeight
				)
					drawMore();
			}}
			ref={grid}
			role='group'
			style={{ gridTemplateColumns: `repeat(${columns}, 1fr)` }}
		>
			{shown.map(({ id, drawing, label: name }, index) => (
				<button
					aria-label={name}
					aria-pressed={id === value}
					className={styles.choice}
					key={id}
					onClick={() => onChoose(id)}
					onKeyDown={move}
					tabIndex={index === Math.max(chosen, 0) ? 0 : -1}
					title={name}
					type='button'
				>
					{drawing}
				</button>
			))}
		</div>
	);
};
