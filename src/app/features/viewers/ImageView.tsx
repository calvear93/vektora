import { type CSSProperties, useState } from 'react';
import { Button, Tooltip } from '#libs/ui-core';
import { useAtom } from 'jotai';
import { atomWithStorage } from 'jotai/utils';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { extensionOf } from './language.model.ts';
import { BarTools } from './shell/BarTools.tsx';
import { SheetPill } from './shell/SheetPill.tsx';
import { usePannedView } from './shell/panned-view.hook.ts';
import styles from './ImageView.module.css';

/** The ground of what is clear: most drawings are made for a light one. */
const isGroundDarkAtom = atomWithStorage(
	'vektora.picture-ground-dark',
	false,
	undefined,
	{ getOnInit: true },
);

export interface ImageViewProps {
	/** What the picture shows, for who cannot see it. */
	alt: string;
	/** The picture, as a data URL. */
	src: string;
}

/**
 * A picture on a table: all of it to start with, and never larger than it is; then as
 * close as the wheel takes it, and dragged. What is clear in it shows a chequered
 * ground.
 *
 * @param props - image view props
 *
 * @returns image view
 */
export const ImageView = ({ alt, src }: ImageViewProps) => {
	const texts = useAppTexts().viewers.sheet;
	const [isDark, setDark] = useAtom(isGroundDarkAtom);
	const [own, setOwn] = useState({ height: 0, width: 0 });
	const { fit, grab, isWhole, pane, setScale, view, zoom } = usePannedView(
		own,
		{ margin: 32, most: 1 },
	);

	return (
		<div className={styles.view}>
			{own.width > 0 && (
				<BarTools>
					<span className={styles.facts}>
						{`${texts.pixels(own.width, own.height)} · ${extensionOf(alt).toUpperCase()}`}
					</span>
					<Tooltip content={texts.darkGround} describes={false}>
						<Button
							aria-pressed={isDark}
							icon='contrast'
							iconOnly
							onClick={() => setDark(!isDark)}
							size='sm'
							variant='ghost'
						>
							{texts.darkGround}
						</Button>
					</Tooltip>
				</BarTools>
			)}
			{/* it takes the keyboard as a whole: `+`, `-` and `0` move it */}
			<div className={styles.pane} data-own-zoom ref={pane} {...grab}>
				<img
					alt={alt}
					className={styles.image}
					data-dark={isDark || undefined}
					data-near={view.scale >= 3 || undefined}
					draggable={false}
					onLoad={({ currentTarget }) =>
						setOwn({
							// a drawing with no size of its own takes the usual one
							height: currentTarget.naturalHeight || 150,
							width: currentTarget.naturalWidth || 300,
						})
					}
					src={src}
					style={
						{
							'--square': `${8 / view.scale}px`,
							transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})`,
							visibility: own.width > 0 ? undefined : 'hidden',
						} as CSSProperties
					}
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
