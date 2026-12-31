import { isApplePlatform, matchesHotkey } from '#libs/ui-core';
import { type RecentKey } from '../../ipc/ipc.model.ts';
import { ALL_TEXT_ACTIONS, TEXT_ACTIONS } from './text-actions.ts';
import { type KeyRole } from '../terminal/terminal.session.ts';

/** What a shortcut can do. The names are the keys of `keybindings` in the settings. */
export const ACTIONS = [
	'palette',
	'quickOpen',
	'goToFile',
	'toggleFiles',
	'toggleGit',
	'toggleHttp',
	'toggleData',
	'toggleLeftBar',
	'toggleBottomBar',
	'toggleRightBar',
	'zoomPane',
	'scrollToEnd',
	'newTab',
	'reopenTab',
	'starTab',
	'closePane',
	'formatDocument',
	'split',
	'answerNext',
	'compose',
	'nextAgent',
	'prompts',
	'newAgent',
	'tellAgent',
	'nextTab',
	'previousTab',
	'nextTabAcross',
	'previousTabAcross',
	'switchTab',
	'switchTabBack',
	'goToTab1',
	'goToTab2',
	'goToTab3',
	'goToTab4',
	'goToTab5',
	'goToTab6',
	'goToTab7',
	'goToTab8',
	'goToTab9',
	'toggleAgents',
	'settings',
	'zoomIn',
	'zoomOut',
	'zoomReset',
	'copy',
	'paste',
	'toggleChanges',
	'toggleAuthors',
	'nextChange',
	'previousChange',
	'duplicate',
	'nextMatch',
	'formatHere',
	'fieldSelectAll',
	'fieldUndo',
	// after the rest: a key the person gave to one of those stays with it
	'openRecent',
	'findText',
	'findAgents',
	'findOpen',
	'findGit',
	'findSettings',
	'goBack',
	'goForward',
	'gitFetch',
	'gitFetchAll',
	'gitPull',
	'gitPush',
	'gitSync',
	'complete',
	...TEXT_ACTIONS.names,
	...TEXT_ACTIONS.clean,
	...TEXT_ACTIONS.lines,
	...TEXT_ACTIONS.convert,
] as const;

export type Action = (typeof ACTIONS)[number];

/** The ones an editor answers by itself, with the keyboard in it: elsewhere the key is free. */
export const EDITOR_ACTIONS = [
	'toggleChanges',
	'toggleAuthors',
	'nextChange',
	'previousChange',
	'duplicate',
	'nextMatch',
	'formatHere',
] as const satisfies readonly Action[];

export type EditorAction = (typeof EDITOR_ACTIONS)[number];

const OF_EDITOR: ReadonlySet<string> = new Set([
	...EDITOR_ACTIONS,
	...ALL_TEXT_ACTIONS,
]);

/** The ones of the box a person writes to Claude in: a terminal alone answers them. */
const OF_FIELD: ReadonlySet<string> = new Set(['fieldSelectAll', 'fieldUndo']);

/** The ones of the line written at the prompt of a shell: elsewhere the key is free. */
const OF_LINE: ReadonlySet<string> = new Set(['complete']);

export type Keybindings = Partial<Record<string, string>>;

/**
 * The keys an action answers to. To zoom in is on `=` where `+` needs Shift, as in a
 * keyboard of the US: elsewhere, and in the numeric pad, `+` is a key of its own, and
 * with Shift it is what that `=` writes.
 *
 * @param bindings - the shortcuts of the settings
 * @param action - the action
 *
 * @returns its shortcuts; none when it has no key
 */
export const keysOf = (bindings: Keybindings, action: Action): string[] => {
	const keys = bindings[action];

	if (!keys) return [];
	if (action !== 'zoomIn' || !keys.endsWith('+=')) return [keys];

	const before = keys.slice(0, -1);

	return [
		keys,
		`${before}+`,
		...(before.includes('shift+') ? [] : [`shift+${before}+`]),
	];
};

/** The actions that go along the tabs when they are side by side, in the title bar. */
const ACROSS: ReadonlySet<string> = new Set([
	'nextTabAcross',
	'previousTabAcross',
]);

/**
 * The shortcuts that answer with the tabs where they are: the keys that go across them
 * are left to the program, and to the page, while the tabs are one over the other.
 *
 * @param bindings - the shortcuts of the settings
 * @param isAcross - whether the tabs are side by side
 *
 * @returns the shortcuts that are heard
 */
export const heardBindings = (
	bindings: Keybindings,
	isAcross: boolean,
): Keybindings =>
	isAcross
		? bindings
		: Object.fromEntries(
				Object.entries(bindings).filter(([name]) => !ACROSS.has(name)),
			);

/** The actions a key that is held goes on doing: the rest are done once. */
export const REPEATED: ReadonlySet<Action> = new Set([
	'nextAgent',
	'nextTab',
	'nextTabAcross',
	'previousTab',
	'previousTabAcross',
	'switchTab',
	'switchTabBack',
	'zoomIn',
	'zoomOut',
]);

/**
 * What a key is to the app while a terminal has the keyboard: one of its shortcuts,
 * copy, paste, or a key for the program.
 *
 * @param bindings - the shortcut of each action
 * @param event - the key
 * @param isAgent - whether an agent runs in the terminal
 * @param recentKey - whether the key of the last folders is the app's there too
 *
 * @returns its role; `null` when it is for the program
 */
export const keyRole = (
	bindings: Keybindings,
	event: KeyboardEvent,
	isAgent = false,
	recentKey: RecentKey = 'always',
): KeyRole => {
	const isApple = isApplePlatform();
	const action = ACTIONS.find(
		(name) =>
			!OF_EDITOR.has(name) &&
			!OF_LINE.has(name) &&
			keysOf(bindings, name).some((keys) =>
				matchesHotkey(keys, event, isApple),
			),
	);

	// a terminal has no document to format or to name: the key is for its program
	if (!action || action === 'formatDocument' || action === 'tellAgent')
		return null;
	// a message is only written to an agent: a shell has its own use for the key
	if (action === 'compose' && !isAgent) return null;
	// a shell looks in its history with it, unless the app takes it
	if (action === 'openRecent' && recentKey === 'outside') return null;

	return action === 'copy' ||
		action === 'paste' ||
		action === 'fieldSelectAll' ||
		action === 'fieldUndo'
		? action
		: 'app';
};

/**
 * Whether a key is a shortcut the app itself answers, wherever the keyboard is. To copy
 * and to paste are of what has the keyboard.
 *
 * @param bindings - the shortcuts of the settings
 * @param event - the key
 *
 * @returns whether the app takes it
 */
export const isAppKey = (bindings: Keybindings, event: KeyboardEvent) => {
	const isApple = isApplePlatform();

	return ACTIONS.some(
		(name) =>
			name !== 'copy' &&
			name !== 'paste' &&
			!OF_EDITOR.has(name) &&
			!OF_FIELD.has(name) &&
			!OF_LINE.has(name) &&
			keysOf(bindings, name).some((keys) =>
				matchesHotkey(keys, event, isApple),
			),
	);
};

/**
 * Whether a key is the shortcut of an action.
 *
 * @param bindings - the shortcuts of the settings
 * @param action - the action
 * @param event - the key
 *
 * @returns whether it is
 */
export const isKeyOf = (
	bindings: Keybindings,
	action: Action,
	event: KeyboardEvent,
) => {
	const keys = bindings[action];

	return Boolean(keys) && matchesHotkey(keys!, event, isApplePlatform());
};

/**
 * The keys of a shortcut, one by one, to show them (`['mod', 'shift', 'T']`).
 *
 * @param keys - the shortcut (`mod+shift+t`)
 *
 * @returns its keys
 */
export const shortcutKeys = (keys: string | undefined) => {
	if (!keys) return [];

	// the key + closes its shortcut (`mod++`): the last + is the key
	const isPlus = keys.endsWith('+');
	const parts = (isPlus ? keys.slice(0, -1) : keys)
		.split('+')
		.filter(Boolean);

	return (isPlus ? [...parts, '+'] : parts).map((part) =>
		part.length === 1 ? part.toUpperCase() : part,
	);
};

const KEY_NAMES: Record<string, string> = {
	alt: 'Alt',
	arrowdown: '↓',
	arrowleft: '←',
	arrowright: '→',
	arrowup: '↑',
	ctrl: 'Ctrl',
	shift: 'Shift',
	tab: 'Tab',
};

/**
 * A shortcut as a person reads it (`Ctrl+Shift+T`).
 *
 * @param keys - the shortcut (`mod+shift+t`)
 *
 * @returns its text; nothing when there is no shortcut
 */
export const shortcutLabel = (keys: string | undefined) => {
	const mod = isApplePlatform() ? '⌘' : 'Ctrl';
	const space = document.documentElement.lang.startsWith('es')
		? 'Espacio'
		: 'Space';
	const parts = shortcutKeys(keys).map((key) =>
		key === 'mod' ? mod : key === ' ' ? space : (KEY_NAMES[key] ?? key),
	);

	return parts.length > 0 ? parts.join('+') : undefined;
};
