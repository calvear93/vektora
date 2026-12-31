import { type PointerEvent, useRef } from 'react';
import { type FileEntry } from '../../ipc/ipc.model.ts';
import { type Ghost, liftGhost } from '../drag/drag-ghost.ts';
import { pressToDrag } from '../drag/drag-press.ts';
import { scrollAtEnds } from '../drag/drag-scroll.ts';
import { nativePath } from '../files/files.model.ts';
import { useFileDrop } from './drop.hook.ts';

/** How long something is held over a closed folder before it opens. */
const OPENS_AFTER = 800;

/** The widest what is dragged is drawn. */
const GHOST_WIDTH = 240;

/**
 * Lets the files of the tree be dragged: to another folder of it, to an agent, to a
 * terminal or to the tabs. A folder that is held over for a moment opens.
 *
 * @param onOpen - opens a folder of the tree
 *
 * @returns what a press on a row starts
 */
export const useFileDrag = (onOpen: (path: string) => void) => {
	const drop = useFileDrop();
	const ghost = useRef<Ghost>(null);

	return (event: PointerEvent<HTMLElement>, entry: FileEntry) => {
		const row = event.currentTarget;
		const tree = row.closest<HTMLElement>('[role="tree"]');

		// a finger scrolls the tree, and a button of the row is pressed
		if (
			!tree ||
			event.pointerType === 'touch' ||
			(event.target as Element).closest('button')
		)
			return;

		let last = { x: event.clientX, y: event.clientY };
		let waiting: { path: string; timer: number } | undefined;
		let scroll: ReturnType<typeof scrollAtEnds> | undefined;

		const look = () => {
			const place = drop.hold({ ...last, count: 1, own: entry.path });
			const under = document
				.elementFromPoint(last.x, last.y)
				?.closest<HTMLElement>(
					'[data-kind="dir"][aria-expanded="false"]',
				);
			const path =
				place?.kind === 'folder' ? under?.dataset.path : undefined;

			if (waiting?.path === path) return;

			clearTimeout(waiting?.timer);
			waiting = path
				? {
						path,
						timer: window.setTimeout(
							() => onOpen(path),
							OPENS_AFTER,
						),
					}
				: undefined;
		};

		pressToDrag(event, tree, {
			onEnd: (isDropped) => {
				clearTimeout(waiting?.timer);
				scroll?.stop();
				ghost.current?.land(null);
				ghost.current = null;
				if (isDropped)
					drop.drop([nativePath(entry.path)], {
						...last,
						own: entry.path,
					});
				else drop.leave();
			},
			onMove: (move) => {
				last = { x: move.clientX, y: move.clientY };
				ghost.current?.move(last);
				look();
				// the list only goes by itself while the pointer is over it
				scroll?.to(
					document
						.elementFromPoint(last.x, last.y)
						?.closest('[role="tree"]') === tree
						? last.y
						: null,
				);
			},
			onStart: () => {
				ghost.current = liftGhost(row, last, {
					leaveOut: 'button',
					maxWidth: GHOST_WIDTH,
				});
				scroll = scrollAtEnds(tree, 'y', look);
			},
		});
	};
};
