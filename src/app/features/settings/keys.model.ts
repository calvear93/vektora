import { type Action, type Keybindings } from '../shortcuts/keybindings.ts';
import { TEXT_ACTIONS } from '../shortcuts/text-actions.ts';

/** The actions by what they are about, in the order they are listed. */
export const KEY_GROUPS = {
	find: [
		'quickOpen',
		'openRecent',
		'goToFile',
		'palette',
		'findText',
		'findAgents',
		'findOpen',
		'findGit',
		'findSettings',
		'settings',
	],
	agents: [
		'newAgent',
		'nextAgent',
		'answerNext',
		'compose',
		'tellAgent',
		'prompts',
		'fieldSelectAll',
		'fieldUndo',
	],
	tabs: [
		'goBack',
		'goForward',
		'newTab',
		'closePane',
		'reopenTab',
		'starTab',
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
		'split',
		'zoomPane',
		'scrollToEnd',
		'complete',
	],
	views: [
		'toggleFiles',
		'toggleGit',
		'toggleHttp',
		'toggleData',
		'toggleAgents',
		'toggleLeftBar',
		'toggleBottomBar',
		'toggleRightBar',
	],
	git: ['gitSync', 'gitFetch', 'gitFetchAll', 'gitPull', 'gitPush'],
	text: ['copy', 'paste', 'formatDocument', 'zoomIn', 'zoomOut', 'zoomReset'],
	editor: [
		'duplicate',
		'nextMatch',
		'formatHere',
		'toggleChanges',
		'nextChange',
		'previousChange',
		'toggleAuthors',
	],
	transform: [
		...TEXT_ACTIONS.names,
		...TEXT_ACTIONS.clean,
		...TEXT_ACTIONS.lines,
		...TEXT_ACTIONS.convert,
	],
} as const satisfies Record<string, readonly Action[]>;

export type KeyGroup = keyof typeof KEY_GROUPS;

const MODIFIERS = new Set(['Alt', 'AltGraph', 'Control', 'Meta', 'Shift']);

/** The keys that do something by themselves, with no other one held. */
const ALONE = /^F\d{1,2}$/u;

/**
 * What was pressed, as a shortcut is written (`mod+shift+t`).
 *
 * @param event - the key
 * @param isApple - whether `mod` stands for ⌘
 *
 * @returns the shortcut; `null` while only keys that modify are held, `undefined` for one
 * that would take a letter from what is typed
 */
export const keysOf = (
	event: Pick<
		KeyboardEvent,
		'altKey' | 'ctrlKey' | 'key' | 'metaKey' | 'shiftKey'
	>,
	isApple: boolean,
) => {
	if (MODIFIERS.has(event.key)) return null;

	const hasMod = isApple ? event.metaKey : event.ctrlKey;
	const other = isApple ? event.ctrlKey : event.metaKey;

	if (!hasMod && !event.altKey && !other && !ALONE.test(event.key))
		return undefined;

	return [
		hasMod && 'mod',
		other && (isApple ? 'ctrl' : 'meta'),
		event.altKey && 'alt',
		event.shiftKey && 'shift',
		event.key.toLowerCase(),
	]
		.filter(Boolean)
		.join('+');
};

/** A shortcut with its keys in one order, for two ways to write it to be told as one. */
const inOrder = (keys: string, isApple: boolean) => {
	const isPlus = keys.endsWith('+');
	const parts = (isPlus ? keys.slice(0, -1) : keys)
		.toLowerCase()
		.split('+')
		.filter(Boolean)
		.map((part) => (part === (isApple ? 'meta' : 'ctrl') ? 'mod' : part));
	const key = isPlus ? '+' : parts.pop();

	return [...parts.toSorted(), key].join('+');
};

/**
 * The other actions that have the same shortcut: only the first one of them answers.
 *
 * @param bindings - the shortcut of each action
 * @param action - the action
 * @param isApple - whether `mod` stands for ⌘
 *
 * @returns those actions
 */
export const sharing = (
	bindings: Keybindings,
	action: Action,
	isApple: boolean,
) => {
	const keys = bindings[action];

	if (!keys) return [];

	const mine = inOrder(keys, isApple);

	return Object.values(KEY_GROUPS)
		.flat()
		.filter(
			(other) =>
				other !== action &&
				Boolean(bindings[other]) &&
				inOrder(bindings[other]!, isApple) === mine,
		);
};
