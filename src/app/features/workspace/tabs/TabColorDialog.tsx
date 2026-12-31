import { ColorPicker, FormDialog, type HexColor } from '#libs/ui-core';
import { atom, useAtom, useAtomValue, useSetAtom } from 'jotai';
import { useState } from 'react';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import { recentColorsAtom } from '../../look/recent-colors.store.ts';
import { type TabColor } from '../tabs.model.ts';
import { colorProps, PALETTE, readHex } from './tab-color.model.ts';
import styles from './tabs.module.css';

/** A colour being chosen: the one it starts from, and who takes the one chosen. */
export interface ColorPick {
	apply: (color: TabColor) => void;
	current?: TabColor;
}

/** The colour being chosen for a tab or a group, while its dialog is open. */
export const colorPickAtom = atom<ColorPick | null>(null);

const FALLBACK = PALETTE[10];

const ColorFields = ({ start }: { start: HexColor }) => {
	const texts = useAppTexts().tabs;
	const recent = useAtomValue(recentColorsAtom);
	const [color, setColor] = useState(start);

	return (
		<div className={styles.colorPick}>
			<input name='color' type='hidden' value={color} />
			<ColorPicker
				aria-label={texts.anyColor}
				onValueChange={setColor}
				recent={recent}
				swatches={PALETTE}
				value={color}
			/>
			<div className={styles.colorRow}>
				{(['light', 'dark'] as const).map((theme) => (
					<span
						className={styles.colorSample}
						data-theme={theme}
						key={theme}
						{...colorProps(color)}
					>
						{texts.colorSample}
					</span>
				))}
			</div>
		</div>
	);
};

/**
 * Where any colour is chosen for a tab or a group: by eye, from a
 * palette, or by its code.
 *
 * @returns tab colour dialog
 */
export const TabColorDialog = () => {
	const texts = useAppTexts().tabs;
	const [pick, setPick] = useAtom(colorPickAtom);
	const keepRecent = useSetAtom(recentColorsAtom);
	const start = readHex(pick?.current ?? '') ?? FALLBACK;

	return (
		<FormDialog
			onOpenChange={(isOpen) => {
				if (!isOpen) setPick(null);
			}}
			onSubmit={(data) => {
				const color = readHex(String(data.get('color') ?? ''));

				if (color) {
					keepRecent(color);
					pick?.apply(color);
					setPick(null);
				}

				return Promise.resolve();
			}}
			open={pick !== null}
			submitLabel={texts.useColor}
			title={texts.otherColorTitle}
		>
			{pick && <ColorFields start={start} />}
		</FormDialog>
	);
};
