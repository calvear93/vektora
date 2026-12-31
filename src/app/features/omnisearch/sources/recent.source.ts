import { type ReactNode } from 'react';
import { type AppTexts } from '../../../i18n/en.ts';
import { type FolderLook, type Harness } from '../../../ipc/ipc.model.ts';
import { nativePath, tidyPath } from '../../files/files.model.ts';
import { type Place, type PlaceKind } from '../../home/places.model.ts';
import { folderKey, ownLook } from '../../workspace/folder-look.model.ts';
import { folderName } from '../../workspace/tabs.model.ts';
import { type SearchItem } from '../omnisearch.model.ts';

/** What the last folders are read from. */
export interface RecentSources {
	/** Whether Claude is there to be opened. */
	hasClaude: boolean;
	harnesses: readonly Harness[];
	looks: readonly FolderLook[];
	/** The folders something is open in, as they are compared. */
	open: ReadonlySet<string>;
	places: readonly Place[];
	texts: AppTexts;
	draw?: (harness: Harness) => ReactNode;
}

/** What is done with a folder. */
export interface RecentHandlers {
	forget: (path: string) => void;
	open: (place: Place) => void;
}

/**
 * The folders that were worked in, the last one first: each opens as it was the last
 * time, with an agent or with only a terminal, or the other way.
 *
 * @param sources - the folders and what is known of them
 * @param handlers - what is done with them
 *
 * @returns the folders, as results
 */
export const recentItems = (
	{
		draw,
		harnesses,
		hasClaude,
		looks,
		open,
		places,
		texts: { search },
	}: RecentSources,
	handlers: RecentHandlers,
): SearchItem[] =>
	places.map(({ kind: last, path }): SearchItem => {
		const key = folderKey(path);
		const harness = harnesses.find(
			(other) => folderKey(other.path) === key,
		);
		const kind: PlaceKind = hasClaude ? last : 'terminal';
		const other: PlaceKind = kind === 'agent' ? 'terminal' : 'agent';

		return {
			id: `recent:${key}`,
			action: search.openAs[kind],
			detail: nativePath(tidyPath(path)),
			icon: kind === 'agent' ? 'bot' : 'terminal',
			kind,
			label: harness?.name ?? folderName(path),
			leading: harness && kind === 'agent' ? draw?.(harness) : undefined,
			name: ownLook(looks, path)?.name || undefined,
			scope: 'recent',
			remove: {
				label: search.forgetRecent,
				run: () => handlers.forget(path),
			},
			run: () => handlers.open({ kind, path }),
			state: open.has(key)
				? { label: search.states.open, tone: 'neutral' }
				: undefined,
			...((other === 'terminal' || hasClaude) && {
				alternative: {
					label: search.openAs[other],
					run: () => handlers.open({ kind: other, path }),
				},
			}),
		};
	});
