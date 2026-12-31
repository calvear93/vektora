import { errorWords } from '../../ipc/error-words.ts';
import { toast, useDialogs } from '#libs/ui-core';
import { useSetAtom, useStore } from 'jotai';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { ipc } from '../../ipc/ipc.ts';
import { mentionOf } from '../agents/agents.model.ts';
import { toldPanesAtom } from '../agents/agents.store.ts';
import { withFiles } from '../agents/composer/composer.model.ts';
import { composersAtom, draftAtom } from '../agents/composer/composer.store.ts';
import {
	joinPath,
	nameOf,
	nativePath,
	parentOf,
	tidyPath,
} from '../files/files.model.ts';
import {
	focusedPathAtom,
	refreshFilesAtom,
	toggleFolderAtom,
} from '../files/files.store.ts';
import { pushNoticeAtom } from '../notifications/notifications.store.ts';
import { openDroppedAtom } from '../system/system.store.ts';
import { getSession } from '../terminal/terminal.registry.ts';
import { useGoToPane } from '../workspace/go-to-pane.hook.ts';
import {
	renameDocumentsAtom,
	workspaceAtom,
} from '../workspace/workspace.store.ts';
import {
	DROP_MAX,
	type FoundPlace,
	isPlainPath,
	placeUnder,
	quotedPath,
	shellKind,
} from './drop.model.ts';
import { type FileField, writePaths } from './field-files.ts';
import { heldFilesAtom } from './drop.store.ts';

/** Where the pointer is, and what it holds when it comes from the tree of files. */
export interface HeldAt {
	count: number;
	own?: string;
	x?: number;
	y?: number;
}

/** How long a copy goes on before it is said that it does. */
const SAID_AFTER = 700;

/**
 * What files that are dragged over the app do: where they are held lights up and says
 * what will be done with them, and letting them go does it. It is the same for the ones
 * of the file manager of the system and the ones of the tree of files. Nothing is sent
 * to an agent nor run in a terminal.
 *
 * @returns what tells where they are held, lets them go and calls it off
 */
export const useFileDrop = () => {
	const { drop: texts, system } = useAppTexts();
	const store = useStore();
	const dialogs = useDialogs();
	const goToPane = useGoToPane();
	const setHeld = useSetAtom(heldFilesAtom);
	const openDropped = useSetAtom(openDroppedAtom);
	const setDraft = useSetAtom(draftAtom);
	const pushNotice = useSetAtom(pushNoticeAtom);
	const refresh = useSetAtom(refreshFilesAtom);
	const toggleFolder = useSetAtom(toggleFolderAtom);
	const setFocused = useSetAtom(focusedPathAtom);
	const renameDocuments = useSetAtom(renameDocumentsAtom);
	const paneOf = (paneId: string) =>
		store
			.get(workspaceAtom)
			.tabs.flatMap(({ panes }) => panes)
			.find(({ id }) => id === paneId);

	const find = ({ own, x, y }: HeldAt): FoundPlace | undefined => {
		const whole = {
			element: document.body,
			place: { kind: 'open' },
		} as const;

		if (x === undefined || y === undefined) return whole;

		const found = placeUnder(document.elementFromPoint(x, y), {
			own,
			hasComposer: (paneId) => store.get(composersAtom).has(paneId),
			kindOf: (paneId) =>
				paneOf(paneId)?.exitCode === undefined && getSession(paneId)
					? store.get(toldPanesAtom).some(({ id }) => id === paneId)
						? 'agent'
						: 'terminal'
					: undefined,
		});

		// with nothing open, all of the window is a place to open something
		return (
			found ??
			(own || document.querySelector('[data-pane-frame], dialog[open]')
				? undefined
				: whole)
		);
	};

	const say = (error: unknown) =>
		toast(errorWords(error), {
			tone: 'danger',
		});

	const putBack = async (moved: ReadonlyArray<[string, string]>) => {
		try {
			for (const [from, to] of moved.toReversed()) {
				await ipc().files.put(to, from, {
					moves: true,
					replaces: false,
				});
				renameDocuments({ from: to, to: from });
			}
		} catch (error) {
			say(error);
		}

		await refresh();
	};

	const putIn = async (
		folder: string,
		paths: readonly string[],
		moves: boolean,
	) => {
		const there = new Set(
			(await ipc().files.list(folder)).map(({ name }) =>
				name.toLowerCase(),
			),
		);
		const items = paths
			.map((path) => tidyPath(path))
			// it is in that folder already
			.filter(
				(path) => parentOf(path).toLowerCase() !== folder.toLowerCase(),
			);
		const taken = items.filter((path) =>
			there.has(nameOf(path).toLowerCase()),
		);

		if (items.length === 0) return;

		const what =
			items.length === 1 ? nameOf(items[0]) : texts.items(items.length);
		const where = nameOf(folder);

		if (
			(moves || taken.length > 0) &&
			!(await dialogs.confirm({
				focus: taken.length > 0 ? undefined : 'confirm',
				tone: taken.length > 0 ? 'danger' : undefined,
				confirmLabel:
					taken.length > 0
						? texts.replace
						: moves
							? texts.move
							: texts.copy,
				message:
					taken.length > 0
						? texts.replaceHint(taken.map(nameOf).join(', '))
						: texts.moveHint(nativePath(folder)),
				title: moves
					? texts.moveTitle(what, where)
					: texts.copyTitle(what, where),
			}))
		)
			return;

		const done: Array<[string, string]> = [];
		const saying = setTimeout(
			() => toast(moves ? texts.moving(what) : texts.copying(what)),
			SAID_AFTER,
		);
		let links = 0;

		try {
			for (const from of items) {
				const to = joinPath(folder, nameOf(from));

				links += await ipc().files.put(from, to, {
					moves,
					replaces: taken.includes(from),
				});
				done.push([from, to]);
				if (moves) renameDocuments({ from, to });
			}
		} catch (error) {
			say(error);
		} finally {
			clearTimeout(saying);
		}

		await toggleFolder({ isOpen: true, path: folder });
		await refresh();

		const last = done.at(-1);

		if (!last) return;

		setFocused(last[1]);
		toast(
			moves
				? texts.moved(done.length, where)
				: texts.copied(done.length, where),
			{
				description: links > 0 ? texts.linksLeft(links) : undefined,
				tone: 'success',
				...(moves && {
					duration: 9000,
					action: {
						label: texts.undo,
						onSelect: () => void putBack(done),
					},
				}),
			},
		);
	};

	const letGo = async (
		paths: readonly string[],
		{ element, place }: FoundPlace,
		{ x, y }: Pick<HeldAt, 'x' | 'y'>,
	) => {
		if (place.kind === 'open') {
			if (!(await openDropped(paths)))
				pushNotice({ title: system.notOpened, tone: 'warning' });

			return;
		}
		// what is written has to be what is seen
		if (!paths.every(isPlainPath))
			return void toast(texts.badName, { tone: 'warning' });

		if (place.kind === 'field')
			return writePaths(element as FileField, paths);
		if (place.kind === 'folder')
			return putIn(place.path, paths, place.isMove);

		const pane = paneOf(place.paneId);
		const session = getSession(place.paneId);

		if (!pane || !session) return;

		if (place.kind === 'agent' && place.isComposer) {
			setDraft({
				paneId: pane.id,
				change: (draft) => withFiles(draft, paths),
			});

			return document
				.querySelector<HTMLElement>(
					`[data-composer="${CSS.escape(pane.id)}"] textarea`,
				)
				?.focus();
		}

		const shell = shellKind(pane.launch.command);

		// in what is written to Claude, they go where they are let go
		if (x !== undefined && y !== undefined)
			await session.field?.goTo({ clientX: x, clientY: y });
		session.insert(
			place.kind === 'agent'
				? paths
						.map((path) =>
							mentionOf(path, pane.cwd ?? pane.launch.cwd),
						)
						.join('')
				: `${paths.map((path) => quotedPath(path, shell)).join(' ')} `,
		);
		goToPane(pane.id);
	};

	return {
		/** Nothing is held any more. */
		leave: () => setHeld(null),
		/** Files are let go at a point of the page. */
		drop: (paths: readonly string[], at: Omit<HeldAt, 'count'>) => {
			const found = find({ ...at, count: paths.length });

			setHeld(null);
			if (!found || paths.length === 0) return;
			if (paths.length > DROP_MAX)
				return void toast(texts.tooMany(DROP_MAX), { tone: 'warning' });

			void letGo(paths, found, at).catch(say);
		},
		/** Files are held at a point of the page. */
		hold: (at: HeldAt) => {
			const found = find(at);
			const box =
				found && found.element !== document.body
					? found.element.getBoundingClientRect()
					: undefined;
			const next = {
				count: at.count,
				place: found?.place,
				...(box && {
					box: {
						height: box.height,
						left: box.left,
						top: box.top,
						width: box.width,
					},
				}),
			};

			// it is told for each step of the pointer: only a change is drawn
			setHeld((held) =>
				JSON.stringify(held) === JSON.stringify(next) ? held : next,
			);

			return found?.place;
		},
	};
};
