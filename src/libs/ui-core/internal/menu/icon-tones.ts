import { type IconName } from '../../icon/icon.registry.ts';

/**
 * What kind of action an entry of a menu is, told by the colour of its icon: the label keeps
 * its ink, and the colour is never the only sign.
 */
export type MenuTone =
	| 'agent'
	| 'create'
	| 'edit'
	| 'git'
	| 'open'
	| 'run'
	| 'settings'
	| 'star'
	| 'terminal';

/** The icons of each kind. One that is in none (copy, move, fold) stays in the ink. */
const ICONS_OF: Record<MenuTone, readonly IconName[]> = {
	agent: ['bot', 'messages-square', 'zap'],
	create: [
		'copy-plus',
		'download',
		'file-plus',
		'folder-plus',
		'notebook-pen',
		'plus',
		'upload',
	],
	edit: [
		'braces',
		'case-sensitive',
		'edit',
		'eraser',
		'palette',
		'regex',
		'shuffle',
		'smile',
		'sort',
		'spell-check',
		'undo-2',
		'wand-sparkles',
	],
	git: [
		'file-diff',
		'git-branch',
		'git-commit',
		'git-fork',
		'git-merge',
		'git-pull-request',
		'history',
		'layers',
		'workflow',
	],
	open: [
		'arrow-right',
		'cloud-download',
		'external-link',
		'eye',
		'file-clock',
		'file-text',
		'folder',
		'folder-open',
		'globe',
		'home',
		'monitor',
		'search',
		'table',
		'table-properties',
	],
	run: ['check', 'cloud-upload', 'database', 'play', 'refresh', 'send'],
	settings: [
		'key',
		'key-round',
		'lock',
		'settings',
		'sliders-horizontal',
		'variable',
	],
	star: ['bookmark', 'filter', 'inbox', 'pin', 'pin-off', 'star'],
	terminal: ['terminal'],
};

const TONES = new Map(
	Object.entries(ICONS_OF).flatMap(([tone, icons]) =>
		icons.map((icon) => [icon, tone as MenuTone] as const),
	),
);

/**
 * The kind an icon tells in a menu.
 *
 * @param icon - the icon of the entry
 * @param own - what the entry says of itself, for an icon that serves more than one kind;
 *   `null` is none
 *
 * @returns the kind; nothing when it stays in the ink of the text
 */
export const menuTone = (
	icon: IconName | undefined,
	own?: MenuTone | null,
): MenuTone | undefined =>
	own === undefined ? icon && TONES.get(icon) : (own ?? undefined);
