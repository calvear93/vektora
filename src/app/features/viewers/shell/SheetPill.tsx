import { Button, Tooltip } from '#libs/ui-core';
import { type ReactNode } from 'react';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import styles from './SheetPill.module.css';

/** Props of what moves around a picture, a diagram or a document. */
export interface SheetPillProps {
	/** How large it is drawn: 1 is its own size. */
	scale: number;
	/** What goes before the zoom: the pages. */
	children?: ReactNode;
	/** Whether all of it is on show already. */
	isWhole?: boolean;
	/** Goes one step closer, or away. */
	onZoom: (step: -1 | 1) => void;
	/** Shows all of it; without it, there is no all of it to show. */
	onFit?: () => void;
	/** Shows it at its own size. */
	onOwnSize?: () => void;
}

/**
 * The zoom of what is looked at from closer or further: the same, and in the same
 * place, for pictures, diagrams and documents.
 *
 * @param props - sheet pill props
 *
 * @returns sheet pill
 */
export const SheetPill = ({
	children,
	isWhole,
	onFit,
	onOwnSize,
	onZoom,
	scale,
}: SheetPillProps) => {
	const texts = useAppTexts().viewers.sheet;
	const percent = `${Math.round(scale * 100)}%`;

	return (
		<div aria-label={texts.zoom} className={styles.pill} role='toolbar'>
			{children}
			{children && <span className={styles.rule} />}
			<Tooltip content={`${texts.zoomOut} (−)`} describes={false}>
				<Button
					icon='minus'
					iconOnly
					onClick={() => onZoom(-1)}
					size='sm'
					variant='ghost'
				>
					{texts.zoomOut}
				</Button>
			</Tooltip>
			{onOwnSize ? (
				<Tooltip content={texts.ownSize} describes={false}>
					<button
						aria-label={`${percent}: ${texts.ownSize}`}
						className={styles.scale}
						onClick={onOwnSize}
						type='button'
					>
						{percent}
					</button>
				</Tooltip>
			) : (
				<span className={styles.scale}>{percent}</span>
			)}
			<Tooltip content={`${texts.zoomIn} (+)`} describes={false}>
				<Button
					icon='plus'
					iconOnly
					onClick={() => onZoom(1)}
					size='sm'
					variant='ghost'
				>
					{texts.zoomIn}
				</Button>
			</Tooltip>
			{onFit && (
				<Tooltip content={`${texts.fit} (0)`} describes={false}>
					<Button
						aria-pressed={isWhole}
						icon='maximize'
						iconOnly
						onClick={onFit}
						size='sm'
						variant='ghost'
					>
						{texts.fit}
					</Button>
				</Tooltip>
			)}
		</div>
	);
};
