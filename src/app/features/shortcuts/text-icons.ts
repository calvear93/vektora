import { type IconName } from '#libs/ui-core';
import { type TextFamily } from './text-actions.ts';

/** The icon of each family. */
export const FAMILY_ICONS = {
	clean: 'eraser',
	convert: 'code',
	lines: 'rows-3',
	names: 'case-sensitive',
} as const satisfies Record<TextFamily, IconName>;
