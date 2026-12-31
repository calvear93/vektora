import { menuTone } from '#libs/ui-core';
import { expect, test } from 'vitest';
import { MENU_ICONS } from './menu-icons.ts';

/**
 * What stays in the ink of the text on purpose: it copies, moves, folds or closes, and with
 * a colour of its own the others would say nothing.
 */
const NEUTRAL: ReadonlySet<string> = new Set([
	'asCode',
	'asCsv',
	'askFirst',
	'authors',
	'cellCode',
	'cellRaw',
	'close',
	'closeOthers',
	'collapse',
	'collapseAll',
	'copy',
	'copyLink',
	'copyMessage',
	'copyRelative',
	'cut',
	'date',
	'discard',
	'disconnect',
	'emptyLines',
	'expand',
	'expandAll',
	'folded',
	'hide',
	'hover',
	'layout',
	'logout',
	'maximize',
	'more',
	'moveDown',
	'moveLeft',
	'moveTo',
	'moveToBottom',
	'moveToLeft',
	'moveToRight',
	'moveUp',
	'number',
	'openBeside',
	'paste',
	'placePersonal',
	'prompts',
	'pull',
	'push',
	'remove',
	'restore',
	'save',
	'selectAll',
	'skip',
	'source',
	'spacesAll',
	'spacesEnds',
	'split',
	'splitDown',
	'splitText',
	'stop',
	'summary',
	'tabsRail',
	'tabsSide',
	'tabsTop',
	'ungroup',
	'unstage',
	'zoomOut',
]);

test('every action has a colour, or has none on purpose', () => {
	const none = Object.entries(MENU_ICONS)
		.filter(([, icon]) => !menuTone(icon))
		.map(([name]) => name);

	expect(none.toSorted()).toStrictEqual([...NEUTRAL].toSorted());
});
