import { type ReactNode, use, useEffect, useId } from 'react';
import { useTexts } from '../../i18n/texts.hook.ts';
import { cx } from '../../internal/cx.ts';
import { FieldContext } from '../../internal/field/field.context.ts';
import { Button } from '../button/Button.tsx';
import { VisuallyHidden } from '../visually-hidden/VisuallyHidden.tsx';
import { SettingsMarks, SettingsPart } from './settings-marks.context.ts';
import styles from './SettingsDialog.module.css';

/**
 * Options of a settings category that belong together: one surface, a row each,
 * under an optional title.
 *
 * @returns group of settings
 */
export const SettingsGroup = ({
	children,
	className,
	title,
}: SettingsGroupProps) => {
	const id = useId();
	// its part is already named so
	const isNamed = use(SettingsPart) === title;
	const heading = isNamed ? undefined : title;

	return (
		<section
			aria-label={isNamed ? title : undefined}
			aria-labelledby={heading ? id : undefined}
			className={cx(styles.group, className)}
			data-setting={title}
		>
			{heading && (
				<h4 className={styles.groupTitle} id={id}>
					{heading}
				</h4>
			)}
			<div className={styles.rows} data-settings-rows=''>
				{children}
			</div>
		</section>
	);
};

/**
 * That an option with no row of its own (the pictures of the themes) waits to be applied,
 * and what it is now; nothing while it does not.
 *
 * @returns the line that says it
 */
export const SettingsWaits = ({ label }: { label: string }) => {
	const { waiting, words } = use(SettingsMarks);
	const texts = useTexts().settings;
	const waits = waiting.get(label);

	return waits ? (
		<p className={styles.waits}>
			<span aria-hidden className={styles.waiting} />
			{waits.now === undefined
				? texts.waiting
				: texts.waitingNow(
						words?.say(label, waits.now, texts) ??
							String(waits.now),
					)}
		</p>
	) : null;
};

/**
 * One option of a settings group: its name and what it does on one side, its
 * control on the other. The control takes the name and the hint of its row, as in
 * a Field (a Switch, a Select, an Input). A control that is a group and names
 * itself (SegmentedControl, RadioGroup) takes `group`: give it the same text as
 * its legend.
 *
 * @example
 * ```tsx
 * <SettingsRow label='Weekly email' hint='A summary every Monday'>
 *   <Switch checked={weekly} onChange={toggleWeekly} />
 * </SettingsRow>
 * ```
 *
 * @returns row of settings
 */
export const SettingsRow = ({
	children,
	className,
	group = false,
	hint,
	label,
}: SettingsRowProps) => {
	const id = useId();
	const texts = useTexts().settings;
	const { changed, onReset, waiting, words } = use(SettingsMarks);
	const isChanged = changed.has(label);
	const waits = waiting.get(label);
	const told = waits
		? waits.now === undefined
			? texts.waiting
			: texts.waitingNow(
					words?.say(label, waits.now, texts) ?? String(waits.now),
				)
		: texts.changed;
	const hintId = hint ? `${id}-hint` : undefined;
	const changedId = isChanged || waits ? `${id}-changed` : undefined;
	const Name = group ? 'span' : 'label';

	// a change is told as its control calls it
	useEffect(() => words?.learn(label, children), [children, label, words]);

	return (
		<div
			className={cx(styles.row, className)}
			data-setting={label}
			data-waiting={waits ? '' : undefined}
		>
			<div className={styles.rowText}>
				<span className={styles.rowName}>
					<Name
						className={styles.rowLabel}
						htmlFor={group ? undefined : id}
						id={`${id}-label`}
					>
						{label}
					</Name>
					{changedId && (
						<span
							className={waits ? styles.waiting : styles.changed}
							data-changed={isChanged || undefined}
							id={changedId}
							title={told}
						>
							<VisuallyHidden>{told}</VisuallyHidden>
						</span>
					)}
				</span>
				{waits && (
					<span aria-hidden className={styles.rowWaiting}>
						{told}
					</span>
				)}
				{hint && (
					<span className={styles.rowHint} id={hintId}>
						{hint}
					</span>
				)}
			</div>
			<div className={styles.rowControl}>
				{isChanged && onReset && (
					<Button
						className={styles.back}
						icon='undo'
						iconOnly
						onClick={() => onReset(label)}
						size='sm'
						variant='ghost'
					>
						{texts.resetOption(label)}
					</Button>
				)}
				{group ? (
					children
				) : (
					<FieldContext
						value={{
							id,
							invalid: false,
							labelId: `${id}-label`,
							describedBy:
								[hintId, changedId].filter(Boolean).join(' ') ||
								undefined,
							required: false,
						}}
					>
						{children}
					</FieldContext>
				)}
			</div>
		</div>
	);
};

export interface SettingsGroupProps {
	/** The rows of the group. */
	children: ReactNode;
	className?: string;
	title?: string;
}

export interface SettingsRowProps {
	/** The control of the option. */
	children: ReactNode;
	/** The name of the option. */
	label: string;
	className?: string;
	/** The control is a group that names itself: the row does not label it. */
	group?: boolean;
	/** What the option does, under its name. */
	hint?: ReactNode;
}
