import { atom } from 'jotai';
import { atomWithStorage } from 'jotai/utils';
import { openTab } from '../workspace/tabs.model.ts';
import { updatePaneAtom, workspaceAtom } from '../workspace/workspace.store.ts';
import { NEW_REGEX, type RegexWork } from './regex.model.ts';

/** An expression the person keeps. */
export interface SavedRegex {
	id: string;
	name: string;
	work: Pick<
		RegexWork,
		'engine' | 'flags' | 'pattern' | 'replacement' | 'text'
	>;
}

const keptAtom = atomWithStorage<unknown>('vektora.regexes', [], undefined, {
	getOnInit: true,
});

const isSaved = (value: unknown): value is SavedRegex => {
	const saved = value as Partial<SavedRegex> | null;

	return (
		typeof saved?.id === 'string' &&
		typeof saved.name === 'string' &&
		typeof saved.work?.pattern === 'string'
	);
};

/** The expressions the person keeps, the last one first; remembered between runs. */
export const savedRegexesAtom = atom(
	(get) => {
		const kept = get(keptAtom);

		return Array.isArray(kept) ? kept.filter(isSaved) : [];
	},
	(get, set, next: (now: SavedRegex[]) => SavedRegex[]) => {
		const kept = get(keptAtom);

		set(keptAtom, next(Array.isArray(kept) ? kept.filter(isSaved) : []));
	},
);

/** Opens a panel to write and try an expression. */
export const openRegexAtom = atom(
	null,
	(
		get,
		set,
		{ title, work = {} }: { title: string; work?: Partial<RegexWork> },
	) => {
		const paneId = crypto.randomUUID();

		set(
			workspaceAtom,
			openTab(
				get(workspaceAtom),
				{
					id: paneId,
					kind: 'regex',
					launch: { args: [], command: '' },
					regex: { ...NEW_REGEX, ...work },
					title,
				},
				{ icon: 'regex' },
			),
		);

		return paneId;
	},
);

/** Changes what a panel of expressions has. */
export const editRegexAtom = atom(
	null,
	(
		get,
		set,
		{ change, paneId }: { change: Partial<RegexWork>; paneId: string },
	) => {
		const regex = get(workspaceAtom)
			.tabs.flatMap(({ panes }) => panes)
			.find(({ id }) => id === paneId)?.regex;

		if (regex)
			set(updatePaneAtom, {
				change: { regex: { ...regex, ...change } },
				paneId,
			});
	},
);
