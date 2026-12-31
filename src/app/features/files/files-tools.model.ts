import { type IconName } from '#libs/ui-core';
import { MENU_ICONS } from '../menus/menu-icons.ts';
import { type ToolSet } from '../tool-order/tool-places.model.ts';

/** What is done with the folder on show, by the name its place is kept under. */
export const FILES_TOOL_ICONS = {
	'new-file': MENU_ICONS.newFile,
	'new-folder': MENU_ICONS.newFolder,
	expand: MENU_ICONS.expandAll,
	'open-in': MENU_ICONS.reveal,
	refresh: MENU_ICONS.refresh,
	terminal: MENU_ICONS.terminal,
	pin: MENU_ICONS.pin,
	'copy-path': MENU_ICONS.copy,
	hidden: MENU_ICONS.hidden,
	repository: MENU_ICONS.placeRepository,
} as const satisfies Record<string, IconName>;

export type FilesToolId = keyof typeof FILES_TOOL_ICONS;

/** The buttons of the explorer: what is seldom changed waits in its menu. */
export const FILES_TOOLS: ToolSet<FilesToolId> = {
	bar: 'files',
	ids: Object.keys(FILES_TOOL_ICONS) as FilesToolId[],
	inMenu: ['hidden', 'repository'],
};
