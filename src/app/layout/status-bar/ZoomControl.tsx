import { Button, formatNumber, Icon, Popover, useLocale } from '#libs/ui-core';
import { useState } from 'react';
import {
	useContentZoom,
	useInterfaceZoom,
} from '../../features/workspace/content-zoom.hook.ts';
import {
	CONTENT_ZOOM,
	INTERFACE_ZOOM,
} from '../../features/workspace/zoom.model.ts';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { useStatusLook } from './status-look.hook.ts';
import styles from './StatusBar.module.css';

interface ZoomRowProps {
	label: string;
	limits: { max: number; min: number };
	/** The zoom now, as a person reads it. */
	percent: string;
	zoom: number;
	onReset: () => void;
	onStep: (direction: -1 | 1) => void;
}

/**
 * One of the two zooms: a step smaller, a step larger, or back to its usual size.
 *
 * @param props - zoom row props
 *
 * @returns zoom row
 */
const ZoomRow = ({
	label,
	limits,
	onReset,
	onStep,
	percent,
	zoom,
}: ZoomRowProps) => {
	const texts = useAppTexts().status;

	return (
		<div aria-label={label} className={styles.zoomRow} role='group'>
			<span className={styles.rowText}>{label}</span>
			<Button
				disabled={zoom <= limits.min}
				icon='minus'
				iconOnly
				onClick={() => onStep(-1)}
				size='sm'
				variant='ghost'
			>
				{texts.zoomSmaller(label)}
			</Button>
			<output className={styles.zoomValue}>{percent}</output>
			<Button
				disabled={zoom >= limits.max}
				icon='plus'
				iconOnly
				onClick={() => onStep(1)}
				size='sm'
				variant='ghost'
			>
				{texts.zoomLarger(label)}
			</Button>
			<Button
				disabled={zoom === 1}
				onClick={onReset}
				size='sm'
				variant='ghost'
			>
				{texts.zoomUsual}
			</Button>
		</div>
	);
};

/**
 * The zoom of the interface, at hand: a step smaller, how large it is, a step larger.
 * The number opens both zooms, this one and the one of the content.
 *
 * @returns zoom control; nothing at its usual size, when the settings say so
 */
export const ZoomControl = () => {
	const texts = useAppTexts().status;
	const { locale } = useLocale();
	const look = useStatusLook();
	const all = useInterfaceZoom();
	const content = useContentZoom();
	const [isOpen, setOpen] = useState(false);
	const isChanged = all.zoom !== 1;
	const percentOf = (zoom: number) =>
		`${formatNumber(Math.round(zoom * 100), locale)}%`;

	// what is being used stays, also as it goes back to its usual size
	if (look.zoom === 'changed' && !isChanged && !isOpen) return null;

	return (
		<div
			aria-label={texts.zoomInterface}
			className={styles.zoom}
			role='group'
		>
			<button
				aria-label={texts.zoomSmaller(texts.zoomInterface)}
				title={texts.zoomSmaller(texts.zoomInterface)}
				className={styles.item}
				disabled={all.zoom <= INTERFACE_ZOOM.min}
				onClick={() => all.step(-1)}
				type='button'
			>
				<Icon name='minus' size='sm' />
			</button>
			<Popover
				align='end'
				className={styles.wide}
				label={texts.zoomTitle}
				onOpenChange={setOpen}
				open={isOpen}
				renderTrigger={(props) => (
					<button
						{...props}
						aria-label={texts.zoom(percentOf(all.zoom))}
						className={styles.item}
						title={texts.zoomTitle}
						type='button'
					>
						{percentOf(all.zoom)}
					</button>
				)}
			>
				<div className={styles.panel}>
					<h2 className={styles.panelTitle}>{texts.zoomTitle}</h2>
					<ZoomRow
						label={texts.zoomInterface}
						limits={INTERFACE_ZOOM}
						onReset={all.reset}
						onStep={all.step}
						percent={percentOf(all.zoom)}
						zoom={all.zoom}
					/>
					<ZoomRow
						label={texts.zoomContent}
						limits={CONTENT_ZOOM}
						onReset={content.reset}
						onStep={content.step}
						percent={percentOf(content.zoom)}
						zoom={content.zoom}
					/>
					<p className={styles.note}>{texts.zoomNote}</p>
				</div>
			</Popover>
			<button
				aria-label={texts.zoomLarger(texts.zoomInterface)}
				title={texts.zoomLarger(texts.zoomInterface)}
				className={styles.item}
				disabled={all.zoom >= INTERFACE_ZOOM.max}
				onClick={() => all.step(1)}
				type='button'
			>
				<Icon name='plus' size='sm' />
			</button>
		</div>
	);
};
