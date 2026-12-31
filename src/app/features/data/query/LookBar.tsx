import { Button, Input } from '#libs/ui-core';
import { useState } from 'react';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import styles from './QueryPane.module.css';

export interface LookBarProps {
	/** What the rows on show were asked to be; empty for all. */
	condition: string;
	isRunning: boolean;
	/** Asks the database for the rows that are so; false when it is not a condition. */
	onApply: (condition: string) => Promise<boolean>;
}

/**
 * What the rows of a table have to be, asked of the database: a search in the rows only
 * looks in the ones that were brought.
 *
 * @param props - look bar props
 *
 * @returns look bar
 */
export const LookBar = ({ condition, isRunning, onApply }: LookBarProps) => {
	const texts = useAppTexts().data.where;
	const [seen, setSeen] = useState(condition);
	const [draft, setDraft] = useState(condition);
	const [isWrong, setWrong] = useState(false);

	// changed from somewhere else: a cell, or the editor
	if (seen !== condition) {
		setSeen(condition);
		setDraft(condition);
		setWrong(false);
	}

	const apply = async (next: string) => setWrong(!(await onApply(next)));

	return (
		<form
			className={styles.look}
			onSubmit={(event) => {
				event.preventDefault();
				if (!isRunning) void apply(draft);
			}}
		>
			<code aria-hidden>WHERE</code>
			<Input
				aria-invalid={isWrong || undefined}
				aria-label={texts.condition}
				className={styles.condition}
				onChange={(event) => {
					setDraft(event.target.value);
					setWrong(false);
				}}
				placeholder={texts.example}
				size='sm'
				spellCheck={false}
				value={draft}
			/>
			{isWrong && <span role='alert'>{texts.onlyOne}</span>}
			{(condition || draft) && (
				<Button
					disabled={isRunning}
					icon='close'
					iconOnly
					onClick={() => {
						setDraft('');
						setWrong(false);
						if (condition) void apply('');
					}}
					size='sm'
					variant='ghost'
				>
					{texts.clear}
				</Button>
			)}
			<Button
				disabled={isRunning || draft.trim() === condition}
				icon='filter'
				size='sm'
				type='submit'
				variant='outlined'
			>
				{texts.apply}
			</Button>
		</form>
	);
};
