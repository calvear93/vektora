import { parseHex } from '#libs/ui-core';
import { type CSSProperties } from 'react';
import { TAB_COLORS, type TabColor } from '../tabs.model.ts';

/*
 * The colour of a tab or of a group: one of the accents of the kit, by name, or any
 * colour the person chose, as `#rrggbb`.
 */

export { parseHex as readHex };

/** Colours offered beside the accents: a wheel of hues that read on light and dark. */
export const PALETTE = [
	'#ef4444',
	'#f97316',
	'#f59e0b',
	'#eab308',
	'#84cc16',
	'#22c55e',
	'#10b981',
	'#14b8a6',
	'#06b6d4',
	'#0ea5e9',
	'#3b82f6',
	'#6366f1',
	'#8b5cf6',
	'#a855f7',
	'#d946ef',
	'#ec4899',
] as const;

/**
 * What an element is given to take a colour: its name, for the accents the styles
 * know, or the colour itself for one the person chose.
 *
 * @param color - the colour; nothing for none
 *
 * @returns the attributes
 */
export const colorProps = (
	color: TabColor | undefined,
): { 'data-color'?: string; style?: CSSProperties } => {
	if (!color) return {};
	if ((TAB_COLORS as readonly string[]).includes(color))
		return { 'data-color': color };

	return {
		'data-color': 'custom',
		style: { '--tab-color': color } as CSSProperties,
	};
};
