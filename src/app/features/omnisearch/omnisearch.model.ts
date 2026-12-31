import {
	fold,
	hasWords,
	type IconName,
	type IconTileColor,
	searchWords,
	type StatusDotProps,
} from '#libs/ui-core';
import { type ReactNode } from 'react';

/*
 * What the search of the title bar works on, as plain data: what each result is, what
 * was typed, how the results are put in order and under which headings they go.
 */

/** What a search is narrowed to. The order is the one of the chips. */
export const SCOPES = [
	'all',
	'open',
	'recent',
	'files',
	'agents',
	'commands',
	'settings',
	'text',
	'git',
] as const;

export type Scope = (typeof SCOPES)[number];

/** The scopes a result can be of. */
export type ItemScope = Exclude<Scope, 'all'>;

/** What a result is: its name goes beside it, and its colour is of its kind. */
export type ItemKind =
	| 'agent'
	| 'branch'
	| 'command'
	| 'commit'
	| 'document'
	| 'file-text'
	| 'file'
	| 'flow'
	| 'harness-command'
	| 'harness'
	| 'more'
	| 'request'
	| 'secret'
	| 'setting'
	| 'task'
	| 'terminal-text'
	| 'terminal'
	| 'theme'
	| 'variable';

/** How something is right now, said in words beside a dot. */
export interface ItemState {
	label: string;
	tone: NonNullable<StatusDotProps['tone']>;
	/** Whether it is under way. */
	isLive?: boolean;
}

/** Something the search finds. */
export interface SearchItem {
	/** Tells it from the others, now and the next time: what was chosen is kept by it. */
	id: string;
	/** What Enter does, in a word or two. */
	action: string;
	kind: ItemKind;
	label: string;
	scope: ItemScope;
	/** Another scope it is found in. */
	alsoIn?: ItemScope;
	/** What Ctrl+Enter does. */
	alternative?: { label: string; run: () => void };
	/** The colour of its icon. */
	color?: IconTileColor;
	/** Where it is, or what it is of. */
	detail?: string;
	disabled?: boolean;
	icon?: IconName;
	/** Whether it is where the person already is. */
	isCurrent?: boolean;
	/** Whether the search stays open once it is chosen. */
	keepsOpen?: boolean;
	/** Its shortcut, as a person reads it. */
	keys?: string;
	/** Other words it is found by. */
	keywords?: readonly string[];
	/** Drawn in the place of the icon: an avatar, the mark of a program. */
	leading?: ReactNode;
	/** Another name of it: it counts as much as the one it shows. */
	name?: string;
	/** The only kind of result the search goes on with once it is chosen. */
	opens?: ItemKind;
	/** Takes it out of its list. */
	remove?: { label: string; run: () => void };
	state?: ItemState;
	run: () => void;
	/** Shows what it would be like while the keys are on it; it gives what undoes it. */
	tryOn?: () => () => void;
}

/** The results under one heading. */
export interface SearchSection {
	id: ItemScope | 'help' | 'suggested';
	/** How many more there are than the ones it has. */
	hidden: number;
	items: SearchItem[];
}

/** The character that narrows a search when it is typed first. */
export const PREFIXES: Readonly<Partial<Record<Scope, string>>> = {
	agents: '@',
	commands: '>',
	git: '#',
	text: '%',
};

/** What shows the prefixes. */
export const HELP = '?';

/** What finds the commands of the harnesses: it stays in the field, as they are written. */
export const HARNESS_COMMAND = '/';

/** How many results a heading has while everything is searched. */
export const PER_SECTION = 5;

/** How many results a search that is narrowed to one kind of thing has at first, and how many more each time. */
export const PER_SCOPE = 100;

/** From how many letters on what is written somewhere is looked for. */
export const TEXT_FROM = 3;

/** How many of the last things chosen are kept, and how many are offered. */
export const RECENTS_KEPT = 20;

const RECENTS_SHOWN = 3;

/** The most open things offered before anything is typed. */
const OPEN_SHOWN = 5;

export interface ReadQuery {
	/** What is looked for. */
	text: string;
	/** Whether the help on the prefixes was asked for. */
	isHelp?: boolean;
	/** The only kind of result wanted. */
	kind?: ItemKind;
	/** The scope a prefix asked for; none when there was no prefix. */
	scope?: Scope;
}

/**
 * What was typed, told apart from the prefix that may start it.
 *
 * @example
 * ```ts
 * readQuery('>split'); // { scope: 'commands', text: 'split' }
 * ```
 *
 * @param typed - what is in the field
 *
 * @returns what is looked for, and where
 */
export const readQuery = (typed: string): ReadQuery => {
	const text = typed.trimStart();
	const first = text.charAt(0);
	const rest = text.slice(1).trimStart();

	if (first === HELP) return { isHelp: true, text: '' };
	if (first === HARNESS_COMMAND)
		return { kind: 'harness-command', scope: 'agents', text: rest };

	const scope = SCOPES.find((name) => first && PREFIXES[name] === first);

	return scope ? { scope, text: rest } : { text: typed.trim() };
};

/** What parts the words of a name: blanks, and what parts a path or an identifier. */
const BREAKS = /[\s()\-./:\\_·]+/u;

interface Searched {
	/** Everything it is found by. */
	all: string;
	/** Its names, whole. */
	names: string[];
	/** The words of each of its names. */
	words: string[][];
}

/** What each result is searched by, folded once: a search asks at every key. */
const SEARCHED = new WeakMap<SearchItem, Searched>();

const searchedOf = (item: SearchItem) => {
	let searched = SEARCHED.get(item);

	if (!searched) {
		const names = [item.label, ...(item.name ? [item.name] : [])].map(fold);

		searched = {
			names,
			words: names.map((name) => name.split(BREAKS).filter(Boolean)),
			all: fold(
				[
					item.label,
					item.name,
					item.detail,
					item.state?.label,
					...(item.keywords ?? []),
				]
					.filter(Boolean)
					.join(' '),
			),
		};
		SEARCHED.set(item, searched);
	}

	return searched;
};

/** How well a name answers a search, from the whole name to a part of it. */
const NAME_SCORE = {
	elsewhere: 15,
	exact: 100,
	initials: 50,
	part: 40,
	start: 80,
	words: 60,
} as const;

/**
 * What a kind of result has over another that answers as well: what is open goes
 * first, what is only written somewhere goes last.
 */
const SCOPE_SCORE: Readonly<Record<ItemScope, number>> = {
	agents: 4,
	commands: 3,
	files: 1,
	git: 0,
	open: 12,
	// what is open there, or its harness, goes before the folder itself
	recent: -20,
	settings: 2,
	text: -100,
};

/** What is past any name: something that cannot be done now, or is already on show. */
const DISABLED = -30;
const CURRENT = -14;

/** An agent that is on show still goes before starting another one of its harness. */
const CURRENT_AGENT = -2;

/** The sentence of a commit has every word: it goes behind what has it for a name. */
const COMMIT = -40;

/** What the last thing chosen has over one that never was. */
const RECENT_SCORE = 5;

const nameScore = (item: SearchItem, words: readonly string[]) => {
	const { all, names, words: parts } = searchedOf(item);
	const phrase = words.join(' ');

	if (names.includes(phrase)) return NAME_SCORE.exact;
	if (names.some((name) => name.startsWith(phrase))) return NAME_SCORE.start;
	if (
		parts.some((name) =>
			words.every((word) => name.some((part) => part.startsWith(word))),
		)
	)
		return NAME_SCORE.words;
	if (
		phrase.length > 1 &&
		parts.some((name) =>
			name
				.map((part) => part.charAt(0))
				.join('')
				.startsWith(phrase),
		)
	)
		return NAME_SCORE.initials;
	if (names.some((name) => hasWords(name, words))) return NAME_SCORE.part;

	return hasWords(all, words) ? NAME_SCORE.elsewhere : undefined;
};

/** A result and how well it answers what was typed. */
export interface Ranked {
	item: SearchItem;
	score: number;
}

/**
 * The results that answer a search, the best first. The name counts most: whole, by
 * its start, by the start of its words, by its initials, by a part of it; then
 * everything else it is found by. Between two that answer as well, what is open and
 * what was chosen last go first. Accents and case aside.
 *
 * @param items - what there is
 * @param query - what is looked for; every result answers an empty one, as they come
 * @param recent - the ids of what was chosen, the last first
 *
 * @returns the results and their scores
 */
export const rank = (
	items: readonly SearchItem[],
	query: string,
	recent: readonly string[] = [],
): Ranked[] => {
	const words = searchWords(query);

	if (words.length === 0) return items.map((item) => ({ item, score: 0 }));

	return items
		.flatMap((item) => {
			const score = nameScore(item, words);

			if (score === undefined) return [];

			const at = recent.indexOf(item.id);

			return [
				{
					item,
					score:
						score +
						SCOPE_SCORE[item.scope] +
						(item.disabled ? DISABLED : 0) +
						(item.isCurrent
							? item.kind === 'agent'
								? CURRENT_AGENT
								: CURRENT
							: 0) +
						(item.kind === 'commit' ? COMMIT : 0) +
						(at === -1
							? 0
							: RECENT_SCORE * (1 - at / RECENTS_KEPT)),
				},
			];
		})
		.toSorted((one, other) => other.score - one.score);
};

/**
 * What is offered before anything is typed: what waits for the person, the rest of
 * what is open, the last things they chose and a few to start from. Never much.
 *
 * @param items - what there is
 * @param recent - the ids of what was chosen, the last first
 * @param suggested - the ids of what is offered to who starts
 *
 * @returns the headings and their results
 */
export const startSections = (
	items: readonly SearchItem[],
	recent: readonly string[],
	suggested: readonly string[],
): SearchSection[] => {
	const byId = new Map(items.map((item) => [item.id, item]));
	const named = (ids: readonly string[]) =>
		ids.flatMap((id) => {
			const item = byId.get(id);

			return item && !item.disabled ? [item] : [];
		});
	const isWaiting = (item: SearchItem) =>
		item.state?.tone === 'warning' && !item.isCurrent;
	const open = items.filter(
		({ isCurrent, scope }) => scope === 'open' && !isCurrent,
	);
	const waiting = [
		...open.filter(isWaiting),
		...open.filter((item) => !isWaiting(item)),
	];
	const last = named(recent).slice(0, RECENTS_SHOWN);
	const sections: SearchSection[] = [
		{
			id: 'open',
			hidden: Math.max(waiting.length - OPEN_SHOWN, 0),
			items: waiting.slice(0, OPEN_SHOWN),
		},
		{ id: 'recent', hidden: 0, items: last },
		{
			id: 'suggested',
			hidden: 0,
			items: named(suggested).filter((item) => !last.includes(item)),
		},
	];

	return sections.filter((section) => section.items.length > 0);
};

/**
 * The results under their headings, one for each kind of place they are in. The
 * heading with the best answer goes first.
 *
 * @param ranked - the results, the best first
 * @param limit - how many each heading has
 *
 * @returns the headings and their results
 */
export const groupSections = (
	ranked: readonly Ranked[],
	limit: number,
): SearchSection[] => {
	// a heading appears where its best result does
	const groups = new Map<ItemScope, SearchItem[]>();

	for (const { item } of ranked) {
		const group = groups.get(item.scope);

		if (group) group.push(item);
		else groups.set(item.scope, [item]);
	}

	return [...groups].map(([id, members]) => ({
		id,
		hidden: Math.max(members.length - limit, 0),
		items: members.slice(0, limit),
	}));
};

/**
 * Whether a result is of what the search is narrowed to. The themes are many, and
 * each is only one: they are found by name, or in a list of their own.
 *
 * @param item - the result
 * @param scope - the scope
 * @param kind - the only kind wanted, if any
 * @param text - what is looked for
 *
 * @returns whether it is
 */
export const isWithin = (
	item: SearchItem,
	scope: Scope,
	kind?: ItemKind,
	text = '',
) =>
	(item.kind !== 'theme' || kind === 'theme' || text !== '') &&
	(scope === 'all' || item.scope === scope || item.alsoIn === scope) &&
	(!kind || item.kind === kind);

/** The kinds of results that are the same thing the next time: only these are kept. */
const KEPT: ReadonlySet<ItemKind> = new Set([
	'command',
	'file',
	'flow',
	'harness',
	'harness-command',
	'request',
	'setting',
	'theme',
]);

/**
 * The last things chosen, with one more. Only what will be there the next time is
 * kept, by its id: never what was typed, nor what a terminal or a file says.
 *
 * @param recent - the ids kept, the last first
 * @param item - what was just chosen
 *
 * @returns the ids to keep
 */
export const rememberItem = (recent: readonly string[], item: SearchItem) =>
	KEPT.has(item.kind)
		? [item.id, ...recent.filter((id) => id !== item.id)].slice(
				0,
				RECENTS_KEPT,
			)
		: [...recent];

/**
 * The scope beside another, around the ends.
 *
 * @param scope - the scope
 * @param step - one forwards or one backwards
 *
 * @returns the scope beside it
 */
export const nextScope = (scope: Scope, step: -1 | 1): Scope =>
	SCOPES[(SCOPES.indexOf(scope) + step + SCOPES.length) % SCOPES.length];
