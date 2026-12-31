import { Field, Icon, Popover } from '#libs/ui-core';
import { type ReactNode } from 'react';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import styles from './look.module.css';

export interface PickerFieldProps {
	children: ReactNode;
	/** What is chosen, in words. */
	current: string;
	label: string;
	/** What is chosen, drawn. */
	mark: ReactNode;
	name: string;
	/** What the form is given. */
	value: string;
	hint?: ReactNode;
	onOpenChange?: (isOpen: boolean) => void;
}

/**
 * A field of a form that shows what is chosen, and opens the panel to choose another.
 *
 * @param props - picker field props
 *
 * @returns picker field
 */
export const PickerField = ({
	children,
	current,
	hint,
	label,
	mark,
	name,
	onOpenChange,
	value,
}: PickerFieldProps) => {
	const texts = useAppTexts().look;

	return (
		<Field hint={hint} label={label} optional>
			<div>
				<input name={name} type='hidden' value={value} />
				<Popover
					className={styles.field}
					label={label}
					onOpenChange={onOpenChange}
					renderTrigger={(props) => (
						<button
							{...props}
							aria-label={texts.choose(label, current)}
							className={styles.trigger}
							type='button'
						>
							<span aria-hidden className={styles.triggerMark}>
								{mark}
							</span>
							<span className={styles.triggerText}>
								{current}
							</span>
							<Icon name='chevron-down' size='sm' />
						</button>
					)}
				>
					{children}
				</Popover>
			</div>
		</Field>
	);
};
