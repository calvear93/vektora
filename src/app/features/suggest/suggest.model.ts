/*
 * What completes looks the same in the whole app: in a terminal, in an editor and in a
 * field an agent reads. This is what one row of it is, and how each kind is told.
 */
import { type IconName } from '#libs/ui-core';
import { type SuggestConfig } from '../../ipc/ipc.model.ts';

export const SUGGEST_STYLES = [
	'jetbrains',
	'card',
	'compact',
	'panel',
] as const;

export type SuggestStyle = (typeof SUGGEST_STYLES)[number];

/** The colour a kind is told with, which is one of the menus (`--ui-tone-*`). */
type Tone =
	| 'agent'
	| 'create'
	| 'edit'
	| 'git'
	| 'open'
	| 'run'
	| 'settings'
	| 'star'
	| 'terminal';

/** How each kind of thing is told, by its icon and its colour. */
export const KINDS = {
	branch: ['git-branch', 'git'],
	column: ['columns', 'open'],
	command: ['terminal', 'open'],
	commit: ['git-commit', 'git'],
	container: ['container', 'open'],
	file: ['file-code', 'open'],
	folder: ['folder', 'star'],
	foreign: ['link', 'terminal'],
	function: ['square-function', 'agent'],
	join: ['link', 'run'],
	key: ['key', 'star'],
	module: ['package', 'edit'],
	option: ['sliders-horizontal', 'settings'],
	past: ['history', 'terminal'],
	program: ['terminal', 'open'],
	remote: ['cloud', 'git'],
	schema: ['folder', 'create'],
	script: ['play', 'run'],
	server: ['server', 'terminal'],
	snippet: ['braces', 'create'],
	stash: ['archive', 'git'],
	tab: ['layers', 'terminal'],
	table: ['table', 'create'],
	tag: ['bookmark', 'git'],
	terminal: ['terminal', 'terminal'],
	type: ['blocks', 'agent'],
	value: ['circle-dot', 'settings'],
	variable: ['variable', 'edit'],
	word: ['code', 'git'],
} as const satisfies Record<string, readonly [icon: IconName, tone: Tone]>;

export type SuggestKind = keyof typeof KINDS;

/** One of the things that are offered. */
export interface SuggestItem {
	/** What tells it from the others of its list. */
	id: string;
	kind: SuggestKind;
	name: string;
	/** What it is for: under it in the style of cards, and in the panel. */
	about?: string;
	/** What it goes under. */
	group?: string;
	/** Something more, in the panel. */
	more?: string;
	/** Where it comes from, at the end of the row. */
	origin?: string;
	/** The file or the folder it is, to draw its own icon. */
	path?: string;
	/** What goes after its name: a type, what a script runs. */
	sign?: string;
}

/**
 * The style of the lists that the settings say.
 *
 * @param style - what is written there
 *
 * @returns one that there is
 */
export const suggestStyle = (style: string | undefined): SuggestStyle =>
	SUGGEST_STYLES.find((one) => one === style) ?? 'jetbrains';

/**
 * Whether what is chosen has its panel beside the list: always in the style that is so,
 * and in the others once the person goes into the list.
 *
 * @param config - the settings of the lists
 * @param isIn - whether the person went into the list
 *
 * @returns whether it is there
 */
export const hasPanel = (
	config: Pick<SuggestConfig, 'panel' | 'style'> | undefined,
	isIn: boolean,
) =>
	(config?.panel ?? true) &&
	(isIn || suggestStyle(config?.style) === 'panel');
