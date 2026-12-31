import { Dialog } from '#libs/ui-core';
import { useEffect, useRef, useState } from 'react';
import { SheetPill } from '../shell/SheetPill.tsx';
import { usePannedView } from '../shell/panned-view.hook.ts';
import { type Size } from '../shell/view.model.ts';
import look from './diagram-look.module.css';
import styles from './DiagramDialog.module.css';

export interface DiagramDialogProps {
	labels: { diagram: string };
	/** The drawing, already clean. */
	svg: string;
	onClose: () => void;
}

/** How large a drawing says it is; a usual size when it does not. */
const sizeOf = (drawing: SVGSVGElement | null): Size => {
	const { height = 0, width = 0 } = drawing?.viewBox.baseVal ?? {};

	return width > 0 && height > 0
		? { height, width }
		: { height: 480, width: 640 };
};

/** The drawing, on its table: it knows its size only once it is there. */
const Drawing = ({ labels, svg }: Omit<DiagramDialogProps, 'onClose'>) => {
	const drawing = useRef<HTMLDivElement>(null);
	const [own, setOwn] = useState<Size>({ height: 0, width: 0 });
	const { fit, grab, isWhole, pane, setScale, view, zoom } = usePannedView(
		own,
		{ margin: 24, most: 3 },
	);

	useEffect(() => {
		if (!drawing.current) return;

		// drawn by Mermaid at its strict level, which cleans what it draws
		drawing.current.innerHTML = svg;

		const image = drawing.current.querySelector('svg');
		const size = sizeOf(image);

		image?.setAttribute('width', String(size.width));
		image?.setAttribute('height', String(size.height));
		image?.style.removeProperty('max-width');
		setOwn(size);
	}, [svg]);

	return (
		<div className={styles.root}>
			<div className={styles.pane} data-own-zoom ref={pane} {...grab}>
				<div
					aria-label={labels.diagram}
					className={`${styles.drawing} ${look.look}`}
					ref={drawing}
					role='img'
					style={{
						transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})`,
					}}
				/>
			</div>
			<SheetPill
				isWhole={isWhole}
				onFit={fit}
				onOwnSize={() => setScale(1)}
				onZoom={zoom}
				scale={view.scale}
			/>
		</div>
	);
};

/**
 * A diagram of a page, large: it is dragged, and zoomed with the wheel.
 *
 * @param props - diagram dialog props
 *
 * @returns diagram dialog
 */
export const DiagramDialog = ({ labels, onClose, svg }: DiagramDialogProps) => (
	<Dialog
		className={styles.dialog}
		onOpenChange={(isOpen) => {
			if (!isOpen) onClose();
		}}
		open
		size='lg'
		title={labels.diagram}
	>
		<Drawing labels={labels} svg={svg} />
	</Dialog>
);
