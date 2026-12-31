/*
 * What can be named with an `@` where an agent is told something: files and folders as it
 * reads them, and the rest in words. A table is only named: what it holds is never there.
 */
import { mentionOf } from '../agents/agents.model.ts';
import { bestOf, foldersOf } from '../agents/composer/composer.model.ts';
import { type SuggestItem } from './suggest.model.ts';

/** Something that can be named, and what is written for it. */
export interface Mention extends SuggestItem {
	insert: string;
}

export type MentionGroup = 'files' | 'git' | 'open' | 'tables';

/** The most of each group: the files are what is named most. */
const MOST: Readonly<Record<MentionGroup, number>> = {
	files: 14,
	git: 6,
	open: 6,
	tables: 8,
};

/** With only files there is room for more of them. */
const ALONE = 40;

/** The name a path ends in, and the folder it is in. */
const partsOf = (path: string) => {
	const whole = path.replace(/\/$/u, '');
	const cut = whole.lastIndexOf('/');

	return {
		name: whole.slice(cut + 1),
		where: cut === -1 ? undefined : whole.slice(0, cut),
	};
};

/**
 * The files of a folder, and the folders they are in, as they are named to an agent that
 * works there.
 *
 * @param files - the files, from the folder
 *
 * @returns what can be named
 */
export const fileMentions = (files: readonly string[]): Mention[] =>
	[...foldersOf(files), ...files].map((path) => {
		const { name, where } = partsOf(path);

		return {
			id: `file:${path}`,
			insert: mentionOf(path, undefined),
			kind: path.endsWith('/') ? 'folder' : 'file',
			name,
			origin: where,
			path,
		};
	});

/**
 * What goes with what is written, by groups: the best of each.
 *
 * @param held - everything that can be named, by its group
 * @param query - what is written after the `@`
 * @param titles - the name of each group
 *
 * @returns the ones to offer
 */
export const mentionsFor = (
	held: ReadonlyArray<readonly [MentionGroup, readonly Mention[]]>,
	query: string,
	titles: Readonly<Record<MentionGroup, string>>,
): Mention[] => {
	const found = held
		.map(
			([group, all]) =>
				[
					group,
					bestOf(
						all,
						query,
						({ name, path }) => path ?? name,
						held.length === 1 ? ALONE : MOST[group],
					),
				] as const,
		)
		.filter(([, items]) => items.length > 0);
	const told = new Set<string>();

	return found.flatMap(([group, items]) =>
		items
			// a file that is open is one of the folder too: it is offered once
			.filter(({ insert }) => !told.has(insert) && told.add(insert))
			.map((item) =>
				// one group alone needs no name
				found.length === 1 ? item : { ...item, group: titles[group] },
			),
	);
};
