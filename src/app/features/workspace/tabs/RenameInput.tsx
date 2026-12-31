import { useRef } from 'react';
import styles from './tabs.module.css';

export interface RenameInputProps {
	/** What a screen reader says the field is. */
	label: string;
	value: string;
	onCancel: () => void;
	onCommit: (value: string) => void;
}

/**
 * The name of a tab or a group, written in place: Enter or leaving the field keeps
 * it, Escape gives it up.
 *
 * @param props - rename input props
 *
 * @returns rename input
 */
export const RenameInput = ({
	label,
	onCancel,
	onCommit,
	value,
}: RenameInputProps) => {
	// Escape leaves the field too: what it wrote is not kept then
	const isGivenUp = useRef(false);

	return (
		<input
			aria-label={label}
			className={styles.rename}
			data-rename
			defaultValue={value}
			onBlur={(event) => {
				if (!isGivenUp.current) onCommit(event.target.value);
			}}
			onKeyDown={(event) => {
				// the keys of a name are not shortcuts of the app
				event.stopPropagation();

				if (event.key === 'Enter') event.currentTarget.blur();
				if (event.key === 'Escape') {
					isGivenUp.current = true;
					onCancel();
				}
			}}
			// the person asked to write it: the keyboard goes to it, its text selected
			ref={(field) => {
				if (field && document.activeElement !== field) {
					field.focus({ preventScroll: true });
					field.select();
				}
			}}
			spellCheck={false}
		/>
	);
};
