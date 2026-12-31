import { type IconName } from '#libs/ui-core';
import { type Figure } from '../../agents/avatar/avatar.model.ts';

/** The avatars offered in the menu of a tab; its dialog has them all. */
export const TAB_FIGURES: readonly Figure[] = [
	'fox',
	'cat',
	'owl',
	'frog',
	'ghost',
	'octopus',
	'martian',
	'astronaut',
	'ninja',
	'invader',
	'rocket',
	'developer',
];

/** The icons a tab can be given. */
export const TAB_ICONS = [
	'terminal',
	'bot',
	'folder',
	'git-branch',
	'code',
	'database',
	'server',
	'cloud',
	'globe',
	'key',
	'zap',
	'star',
] as const satisfies readonly IconName[];
