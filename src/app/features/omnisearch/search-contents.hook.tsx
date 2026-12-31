import { useAtomValue, useSetAtom } from 'jotai';
import { useEffect, useRef, useState } from 'react';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { type FileHit } from '../../ipc/ipc.model.ts';
import { ipc } from '../../ipc/ipc.ts';
import {
	findFiles,
	gitMarks,
	relativeTo,
	tidyPath,
} from '../files/files.model.ts';
import { pinnedRootAtom } from '../files/files.store.ts';
import { type GitBranch, type GitCommit } from '../git/git.model.ts';
import { gitDirAtom, gitViewAtom, openHistoryAtom } from '../git/git.store.ts';
import { useSwitchBranch } from '../git/switch-branch.hook.ts';
import { type TerminalMatch } from '../terminal/terminal-search.model.ts';
import { getSession } from '../terminal/terminal.registry.ts';
import { canSplit, type Pane, tabTitle } from '../workspace/tabs.model.ts';
import {
	openDocumentAtom,
	workspaceAtom,
} from '../workspace/workspace.store.ts';
import { type Scope, type SearchItem, TEXT_FROM } from './omnisearch.model.ts';
import { PaneMark } from './PaneMark.tsx';
import { useGoToPane } from '../workspace/go-to-pane.hook.ts';
import { useSearchLocale } from './search-items.hook.tsx';
import { fileItems, fileTextItems } from './sources/files.source.ts';
import { gitItems } from './sources/git.source.ts';

/** How long after the last key terminals and files are read, in milliseconds. */
const TERMINAL_DELAY = 120;
const FILES_DELAY = 200;

/** How many lines of a terminal are given: among everything, and by themselves. */
const LINES_AMONG_ALL = 3;
const LINES_ALONE = 20;

/** How many of the last commits are searched. */
const COMMITS = 200;

/** How long a terminal takes to be laid out once its tab is on show. */
const LAID_OUT = 120;

interface Folder {
	paths: string[];
	root: string;
}

/** The files under the folder of the tree, read once each time the search opens. */
const useFolder = () => {
	const dir = useAtomValue(gitDirAtom);
	const pinned = useAtomValue(pinnedRootAtom);
	const [folder, setFolder] = useState<Folder | null>(null);
	const from = pinned ?? dir;

	useEffect(() => {
		let isCurrent = true;

		void (async () => {
			try {
				if (!from) throw new Error('no folder');

				const root = tidyPath(pinned ?? (await ipc().files.root(from)));
				const paths = await ipc().files.walk(root);

				if (isCurrent) setFolder({ paths, root });
			} catch {
				if (isCurrent) setFolder({ paths: [], root: '' });
			}
		})();

		return () => {
			isCurrent = false;
		};
	}, [from, pinned]);

	return folder;
};

interface Repository {
	branches: GitBranch[];
	commits: GitCommit[];
}

const NO_REPOSITORY: Repository = { branches: [], commits: [] };

/** The branches and the last commits of the repository, read when the search opens. */
const useRepository = () => {
	const dir = useAtomValue(gitDirAtom);
	const [repository, setRepository] = useState<Repository | null>(null);

	useEffect(() => {
		let isCurrent = true;

		void (async () => {
			try {
				if (!dir) throw new Error('no folder');

				const [branches, commits] = await Promise.all([
					ipc().git.branches(dir),
					ipc().git.log(dir, COMMITS),
				]);

				if (isCurrent) setRepository({ branches, commits });
			} catch {
				// no repository, or one that is not trusted: there is nothing to find
				if (isCurrent) setRepository(NO_REPOSITORY);
			}
		})();

		return () => {
			isCurrent = false;
		};
	}, [dir]);

	return repository;
};

interface Line {
	match: TerminalMatch;
	pane: Pane;
	/** The name of its tab. */
	title: string;
}

/** Something found for a text: it is of no use for another one. */
interface Found<T> {
	hits: T[];
	query: string;
}

/** The lines of the open terminals and agents that have a text. */
const useTerminalLines = (query: string, isAlone: boolean) => {
	const { tabs } = useAtomValue(workspaceAtom);
	const [found, setFound] = useState<Found<Line> | null>(null);
	const limit = isAlone ? LINES_ALONE : LINES_AMONG_ALL;

	useEffect(() => {
		if (!query) return;

		let timer: ReturnType<typeof setTimeout>;
		const hits: Line[] = [];
		const left = tabs.flatMap((tab) =>
			tab.panes.map((pane) => ({ pane, tab })),
		);
		// a terminal at a time: a long history does not hold what is being typed
		const look = () => {
			const next = left.shift();

			if (!next) return setFound({ hits, query });

			const { pane, tab } = next;

			for (const match of getSession(pane.id)?.find(query, limit) ?? [])
				hits.push({
					match,
					pane,
					title: tab.panes.length === 1 ? tabTitle(tab) : pane.title,
				});

			timer = setTimeout(look);
		};

		timer = setTimeout(look, TERMINAL_DELAY);

		return () => clearTimeout(timer);
	}, [limit, query, tabs]);

	return query && found?.query === query ? found.hits : [];
};

/** The lines of the files of a folder that have a text, as far as it was read. */
interface FoundLines extends Found<FileHit> {
	/** Where the last part stopped; none when all of the folder was read. */
	after: string | null;
	/** How many parts were read: some have nothing. */
	parts: number;
}

/**
 * The lines of the files of a folder that have a text, by parts: the first at once, and
 * the next each time more is asked for.
 *
 * @param root - the folder
 * @param query - the text; nothing is looked for without one
 *
 * @returns what was found, nothing while the first part is read, and what asks for more
 */
const useFileLines = (root: string | undefined, query: string) => {
	const [found, setFound] = useState<FoundLines | null>(null);
	const [isLoading, setLoading] = useState(false);
	// the last thing looked for: what is found for one before is of no use
	const asked = useRef(0);
	const known = found?.query === query ? found : null;

	useEffect(() => {
		if (!root || !query) return;

		const mine = ++asked.current;
		const timer = setTimeout(async () => {
			const { after, hits } = await ipc()
				.files.search(root, query)
				.catch(() => ({ after: null, hits: [] }));

			if (mine !== asked.current) return;

			setFound({ after, hits, parts: 1, query });
			setLoading(false);
		}, FILES_DELAY);

		return () => {
			asked.current += 1;
			clearTimeout(timer);
		};
	}, [query, root]);

	const more = async () => {
		if (!root || !known?.after || isLoading) return;

		const mine = ++asked.current;

		setLoading(true);

		const { after, hits } = await ipc()
			.files.search(root, query, known.after)
			.catch(() => ({ after: null, hits: [] }));

		if (mine !== asked.current) return;

		// the file it stopped at may be gone: it then starts over
		const lines = new Set(
			known.hits.map(({ line, path }) => `${path}:${line}`),
		);

		setFound({
			after,
			hits: [
				...known.hits,
				...hits.filter(
					({ line, path }) => !lines.has(`${path}:${line}`),
				),
			],
			parts: known.parts + 1,
			query,
		});
		setLoading(false);
	};

	return {
		hasMore: Boolean(known?.after),
		hits: known?.hits ?? null,
		isLoading: isLoading && known !== null,
		more: () => void more(),
		parts: known?.parts ?? 0,
	};
};

/** What has to be read to be found. */
export interface SearchContents {
	/** The files that match, the best first; the first ones for no text. */
	files: SearchItem[];
	/** The branches, and the commits when there is enough to look for. */
	git: SearchItem[];
	/** Whether there is a folder to look in. */
	hasFolder: boolean;
	/** Whether something is still being read. */
	isLooking: boolean;
	/** The rest of the text of the files, which is looked into by parts. */
	rest: {
		hasMore: boolean;
		isLoading: boolean;
		/** How many parts were read. */
		parts: number;
		more: () => void;
	};
	/** The files chosen before that are still there. */
	recentFiles: SearchItem[];
	/** The lines of terminals, then the lines of files. */
	text: SearchItem[];
}

/**
 * What a search finds in what has to be read: the files of the folder, the
 * repository, what terminals say and what files say. The files are only read inside
 * when the search is narrowed to texts.
 *
 * @param query - what is looked for
 * @param scope - what the search is narrowed to
 * @param recent - the ids of what was chosen, the last first
 * @param limit - how many files are wanted
 *
 * @returns what is found so far
 */
export const useSearchContents = (
	query: string,
	scope: Scope,
	recent: readonly string[],
	limit: number,
): SearchContents => {
	const texts = useAppTexts();
	const locale = useSearchLocale();
	const folder = useFolder();
	const repository = useRepository();
	const { branches, commits } = repository ?? NO_REPOSITORY;
	const workspace = useAtomValue(workspaceAtom);
	const status = useAtomValue(gitViewAtom)?.status;
	const openDocument = useSetAtom(openDocumentAtom);
	const openHistory = useSetAtom(openHistoryAtom);
	const switchTo = useSwitchBranch();
	const goToPane = useGoToPane();
	const wanted = query.length >= TEXT_FROM ? query : '';
	const isText = scope === 'text';
	const lines = useTerminalLines(
		isText || scope === 'all' ? wanted : '',
		isText,
	);
	const root = folder?.root;
	const { hits, ...rest } = useFileLines(root, isText ? wanted : '');
	const handlers = {
		open: (path: string, line?: number) => openDocument({ line, path }),
		...(canSplit(workspace) && {
			openBeside: (path: string) =>
				openDocument({ isBeside: true, path }),
		}),
	};
	const sources = {
		marks: status ? gitMarks(status.root, status.files) : new Map(),
		root: root ?? '',
		texts,
		open: new Set(
			workspace.tabs.flatMap((tab) =>
				tab.panes.flatMap(({ document }) =>
					document ? [tidyPath(document.path).toLowerCase()] : [],
				),
			),
		),
	};
	const toItems = (paths: readonly string[]) =>
		fileItems(paths, sources, handlers);
	const recentPaths =
		folder && root
			? recent.flatMap((id) => {
					if (!id.startsWith('file:')) return [];

					const path = relativeTo(root, id.slice('file:'.length));

					return folder.paths.includes(path) ? [path] : [];
				})
			: [];

	return {
		rest,
		hasFolder: folder === null || Boolean(root),
		recentFiles: toItems(recentPaths),
		files:
			folder && (scope === 'files' || (scope === 'all' && query))
				? toItems(findFiles(folder.paths, query, limit))
				: [],
		git:
			scope === 'git' || (scope === 'all' && query)
				? gitItems(
						branches,
						scope === 'git' || wanted ? commits : [],
						texts,
						locale,
						{
							switchTo: (branch) => void switchTo(branch),
							showCommit: (hash) => openHistory(hash),
						},
					)
				: [],
		isLooking:
			(isText && Boolean(wanted && root) && hits === null) ||
			((scope === 'all' || scope === 'files') && folder === null) ||
			((scope === 'all' || scope === 'git') && repository === null),
		text: [
			...lines.map(({ match, pane, title }): SearchItem => ({
				id: `terminal-text:${pane.id}:${match.row}`,
				action: texts.search.actions.goTo,
				detail: title,
				icon: 'terminal',
				kind: 'terminal-text',
				label: match.text,
				leading: <PaneMark pane={pane} />,
				scope: 'text',
				run: () => {
					goToPane(pane.id);
					// a tab that was hidden takes its size first: its lines may move
					setTimeout(
						() => getSession(pane.id)?.reveal(query, match),
						LAID_OUT,
					);
				},
			})),
			...(isText && hits && root
				? fileTextItems(hits, root, texts, handlers)
				: []),
		],
	};
};
