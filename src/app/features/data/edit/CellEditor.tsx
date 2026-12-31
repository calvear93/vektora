import { useEffect, useId, useRef, useState } from 'react';
import styles from './Edit.module.css';

/** Where the editing goes on after a value is taken. */
export type EditStep = 'down' | 'left' | 'right' | 'stay';

export interface CellEditorProps {
	isNumber: boolean;
	label: string;
	text: string;
	/** Leaves the value as it was. */
	onCancel: () => void;
	/** Takes what was written; gives what is wrong with it, when it is not taken. */
	onDone: (text: string, step: EditStep) => string | undefined;
}

/**
 * The value of a cell while it is written over: Enter and Tab take it and go on, Escape
 * leaves it as it was, and Shift+Enter is a line of its own.
 *
 * @param props - cell editor props
 *
 * @returns cell editor
 */
export const CellEditor = ({
	isNumber,
	label,
	onCancel,
	onDone,
	text,
}: CellEditorProps) => {
	const id = useId();
	const [wrong, setWrong] = useState<string>();
	const field = useRef<HTMLTextAreaElement>(null);
	/** It is over: that the keyboard leaves it says nothing more. */
	const isOver = useRef(false);

	useEffect(() => {
		field.current?.focus({ preventScroll: true });
		field.current?.select();
	}, []);

	const end = (step: EditStep) => {
		if (isOver.current) return;

		const told = onDone(field.current!.value, step);

		isOver.current = told === undefined;
		setWrong(told);
	};

	return (
		<>
		<textarea
			aria-describedby={wrong ? id : undefined}
			aria-invalid={wrong !== undefined}
			aria-label={label}
			className={styles.editor}
			data-number={isNumber || undefined}
			defaultValue={text}
			onBlur={() => {
				end('stay');
				// what is not good is not kept, once nobody is at it
				if (!isOver.current) {
					isOver.current = true;
					onCancel();
				}
			}}
			onContextMenu={(event) => event.stopPropagation()}
			onDoubleClick={(event) => event.stopPropagation()}
			onInput={() => setWrong(undefined)}
			onKeyDown={(event) => {
				event.stopPropagation();
				if (event.nativeEvent.isComposing) return;

				if (event.key === 'Escape') {
					event.preventDefault();
					isOver.current = true;
					onCancel();
				} else if (event.key === 'Tab') {
					event.preventDefault();
					end(event.shiftKey ? 'left' : 'right');
				} else if (event.key === 'Enter' && !event.shiftKey) {
					event.preventDefault();
					end('down');
				}
			}}
			onPointerDown={(event) => event.stopPropagation()}
			onPointerMove={(event) => event.stopPropagation()}
			ref={field}
			rows={1}
			spellCheck={false}
		/>
		{wrong && (
			<span className={styles.wrong} id={id} role='alert'>
				{wrong}
			</span>
		)}
		</>
	);
};
