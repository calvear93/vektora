import { Icon, type IconName } from '#libs/ui-core';
import { useAppTexts } from '../../../../i18n/texts.hook.ts';
import { type MarkKind, type PlanMark } from './plan-review.model.ts';
import styles from './PlanReview.module.css';

/** What tells each kind of correction. */
export const MARK_ICONS: Record<MarkKind, IconName> = {
	comment: 'message-circle',
	remove: 'trash',
	replace: 'edit',
};

export interface PlanNoteProps {
	isLit: boolean;
	mark: PlanMark;
	onDrop: () => void;
	/** Lights the piece it is about, or no longer. */
	onLight: (isLit: boolean) => void;
	/** Goes to the piece it is about, and changes what is said of it. */
	onOpen: () => void;
	/** Whether it is at the margin, apart from its text: it says which one it is. */
	isAside?: boolean;
}

/**
 * A correction of a plan, as a note: what it is about, and what is said of it.
 *
 * @param props - the correction
 *
 * @returns plan note
 */
export const PlanNote = ({
	isAside,
	isLit,
	mark: { id, kind, quote, text },
	onDrop,
	onLight,
	onOpen,
}: PlanNoteProps) => {
	const texts = useAppTexts().asks.correct;

	return (
		<div
			className={styles.note}
			data-kind={kind}
			data-lit={isLit || undefined}
			data-note={id}
			onPointerEnter={() => onLight(true)}
			onPointerLeave={() => onLight(false)}
		>
			<button className={styles.said} onClick={onOpen} type='button'>
				<b>
					<Icon name={MARK_ICONS[kind]} size='xs' />
					{texts.kinds[kind]}
				</b>
				{isAside && <q>{quote}</q>}
				{text && <span>{text}</span>}
			</button>
			<button
				aria-label={texts.drop}
				className={styles.drop}
				onClick={onDrop}
				title={texts.drop}
				type='button'
			>
				<Icon name='close' size='xs' />
			</button>
		</div>
	);
};
