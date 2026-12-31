import { type IconName } from '#libs/ui-core';
import { atomWithStorage } from 'jotai/utils';

/** What the status bar can show, in the order its menu lists them. */
export const STATUS_ITEMS = [
	'branch',
	'sync',
	'shell',
	'runtime',
	'claude',
	'agents',
	'session',
	'context',
	'command',
	'document',
	'task',
	'ports',
	'environment',
	'exports',
	'words',
	'zoom',
	'usage',
	'performance',
	'notices',
] as const;

export type StatusItem = (typeof STATUS_ITEMS)[number];

/** The icon of each in the menu that shows or hides them. */
export const STATUS_ICONS: Record<StatusItem, IconName> = {
	agents: 'bot',
	branch: 'git-branch',
	claude: 'link',
	command: 'clock',
	context: 'chart-pie',
	document: 'file-text',
	environment: 'variable',
	exports: 'download',
	notices: 'bell',
	performance: 'activity',
	ports: 'plug',
	runtime: 'package',
	session: 'brain',
	shell: 'terminal',
	sync: 'refresh',
	task: 'calendar-check',
	usage: 'gauge',
	words: 'speech',
	zoom: 'search',
};

/** What the person took off the status bar, kept for the next run. */
export const hiddenStatusAtom = atomWithStorage<StatusItem[]>(
	'vektora.status.hidden',
	[],
	undefined,
	{ getOnInit: true },
);
